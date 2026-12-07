## 结论

**总览（先说没问题的部分）**：8 条目标路由全部有 `authed(req)` 鉴权闸，未发现未鉴权路由；请求体也都受上限约束（`readBody` 默认 `CRED_BODY_MAX = 4096`，web.mjs:213/305），不存在把超大 body 读进内存的路径。因此「未鉴权」与「body 完全没限长」两项，**不成立**。问题集中在「超限后的处理不一致」与「参数未做显式限制」。

高危：**0 条**。以下按 中 / 低 / 待验证 列。

---

### 中

**M1｜5 条写面 body 超限时不返回 413，直接降级为 `{}`/`null` 继续执行**
`readBodyRaw` 溢出时返回 `null`（不是空串），`readBody` 原样透传（web.mjs:262、305，注释原文：「溢出 finish(null) + 摘监听排空不拆 socket；调用方判 null」）。但下面 5 条路由没判 `null`：

- recall：`const raw3 = await readBody(req)` → `body3 = raw3 ? JSON.parse(raw3) : null` → `collaborationOps.recall({ runId: body3?.runId, roles: body3?.roles })`（web.mjs:1529-1533）
- note：`const raw2 = await readBody(req)` → `...addLeadNote({ runId: body2?.runId, text: body2?.text })`（web.mjs:1541-1545）
- subtasks/clear：`const raw = await readBody(req)` → `JSON.parse(raw || '{}')` → `const keep = Math.max(1, Math.min(500, Number(body?.keep) || 50))` → `subtaskStore.clearTerminal(keep)`（web.mjs:1686-1691）
- tasks/delete：`const raw = await readBody(req)` → `taskboardOps().remove(String(body?.id ?? ''))`（web.mjs:1709-1713）

对照同族已有正确写法的 accept/heal：`if (rawBody === null) { sendJson(res, 413, ...) }`（web.mjs:1513-1514、1557-1558）。影响：已通过鉴权的一次超限请求，服务端不报 413，而是**按默认参数继续执行破坏性动作**（subtasks/clear 走 keep=50 真删；tasks/delete 走空 id 调 remove），操作者拿不到「你发的东西被拒了」的真话——属「账不撒谎」纪律的反面。危险性受 authed 闸限制，不是未鉴权可利用面。

**M2｜recall / note 缺「引擎未接线」503 检查，错误码语义降级**
其他协作路由都有接线检查：`if (!collaborationOps || typeof collaborationOps.list !== 'function') { sendJson(res, 503, ...) }`（web.mjs:1471-1473、1487-1489、1510-1512、1554-1556）。recall、note 没有：直接 `collaborationOps.recall(...)`（web.mjs:1533）、`collaborationOps.addLeadNote(...)`（web.mjs:1545）。未接线时抛 `TypeError: ... is not a function`，被 `catch` 吞成 **400**（web.mjs:1535-1536、1547-1548），而不是 503「重启壳」。进程不崩，但运维提示失真。

**M3｜参数在路由层未见显式钳制**
- `/web/collaboration`：`goal`、`roles` 原样透传 `collaborationOps.start({ goal: body.goal, sid, roles: body.roles })`（web.mjs:1499），路由层无 trim/slice/类型检查；仅靠 16KB 体上限兜底（web.mjs:1490）。`sid` 有形状钉（`/^web-[A-Za-z0-9_-]{1,100}$/`，web.mjs:1494-1496）——这项是好的。
- `/web/collaboration/note`：`text` 无长度钳（web.mjs:1545），仅受 4KB 体上限约束，且叠加 M1（无 413）。
- `runId` 在 accept / recall / heal 三处均为未做形状校验就传参（web.mjs:1518、1533、1562）；对比同文件 `/web/books/access` 对 sid 有 `/^[A-Za-z0-9._-]{8,80}$/` 钉（web.mjs:1727 区）。
- `/web/tasks/delete`：`String(body?.id ?? '')` 无形状钉直接进 `remove`（web.mjs:1713），空串直达下游。
「路由层未钳」是观察事实；**下游是否补钳见 V2/V3**，不作为「必然可注入」的结论。

**M4｜测试覆盖缺口**
`shell/test/web.test.mjs` 只覆盖了 collaborations 匿名 401（:1476）、accept/heal 匿名 401（:1500-1502）、accept 空体与 4097 字节超长体（:1504-1506）。**note / recall / subtasks/clear / tasks/delete 的 401 与 413 无测试**——这正是 M1 未被及早发现的原因。

### 低

**L1｜同一协作族两套体上限**：create 用 16384（web.mjs:1490），accept/heal 用显式 4096（1513、1557），recall/note 用默认 4096（1529、1541）。语义上合理（create 要带 goal），但同族不一致，后续加路由易漏。

**L2｜删除面只有 log 无审计行**：subtasks/clear 只 `log('子任务记录清理：删 ' + removed + ' 条终态…')`（web.mjs:1692），tasks/delete 仅响应 `removed`（web.mjs:1713-1714），均无 `appendAudit`；对照同文件 `/web/books/access` 有 `appendAudit(shellDir, { action: 'book.access', ... })`。降级为低的理由：代码注释自述「任务卡非账本，无 append-only 义务」（web.mjs:1701），但「谁在何时删了多少」的痕迹仍只有滚动日志。

**L3｜格式粘连**：`}    if (method === 'POST' && path === '/web/collaboration/note') {` 同行（web.mjs:1539），语义无影响，但读闸时容易看漏。

### 待验证（不冒充结论）

- **V1**：`authed()`（web.mjs:679）实现未读。无法确认：无 `webToken` 时 8 条路由是否 fail-closed（部分家族路由有独立 `if (!webToken) 503` 前置，如 /web/session、/web/books、/web/body，这 8 条没有），以及 `tokenMatches` 是否常量时间比较。
- **V2**：`collaborationOps.start / addLeadNote / recall` 内部是否钳 `goal` 长度、`roles` 形状（是否数组/白名单）、`text` 长度、`runId` 形状——未读协作模块，M3 的严重度取决于此。
- **V3**：`taskboardOps().remove('')` 是否抛错/误删（决定 tasks/delete 空 id 的实际后果）。
- **V4**：这些路由在 method 不匹配时是否落到文件下游兜底 404（未读文件尾部），不排除「POST 到 GET 名」落到别的分支。

---

**审核纪律执行记录**：只用 `grepFiles` / `readFile`；未修改任何文件；未读 `collaborationOps`/`taskboardOps` 实现与 `authed()` 体，故以上涉及它们的一律标待验证。证据位置：`shell/web.mjs` 行 205/213/262/305/679/1469-1568/1683-1716；`shell/test/web.test.mjs` 行 1473-1506。
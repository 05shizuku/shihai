# R1 轮审查报告 · 分工 B：QQ 桥（dsh-qq-bridge）

- 轮次：R1（只审不修） · 分工：B「耳朵嘴」 · 日期：2026-11-29
- 量尺：《Amikar 完整功能与实现说明书》§一/§五/§八/§十一/§十二 + 《审核清单-对照说明书》十二查
- 方法：纯静态逐行（收信 → extractText → formatPrompt → 递话 → 认领挂起 → 点名闸 → deliver 全链控制流跟读；无运行、无 git、无测试执行）

## 范围与读法

| 文件 | 物理行数 | 读法 |
|---|---|---|
| dsh-qq-bridge/index.js | 1916 | 逐行（任务书「1854 行」为非空行计；本报告行号一律为**物理行号**，含空行，可直接定位） |
| dsh-qq-bridge/client.js | 423 | 逐行 |
| dsh-qq-bridge/lib/bridge.js | 706 | 逐行 |
| dsh-qq-bridge/lib/onebot.js | 231 | 逐行 |
| dsh-qq-bridge/lib/photos.js | 224 | 逐行 |
| dsh-qq-bridge/lib/report.js | 106 | 逐行 |
| dsh-qq-bridge/lib/scope.js | 63 | 逐行 |
| dsh-qq-bridge/lib/stickers.js | 150 | 逐行 |
| dsh-qq-bridge/lib/heartbeat.js | 81 | 逐行 |
| test/ 五件 + tools/smoke.mjs | — | 契约参照跳读（用例清单全扫，未逐行） |

（各文件物理行数与任务书行数的差 = 空行数；lib/bridge.js 实际 706 物理行、任务书 662 同为非空行口径。）

**过检项（核对过、无发现，立此存照）**：

- 令牌脱敏三出口全盖：`buildStatus`（index.js:560）、`GET /config`（:741）、`POST /config` 回显（:771）均过 `redactCfg`；`/selftest` 不回显 token（:790-798）；日志行只落 URL 不落 token（:382）。未发现第四出口。
- 私聊白名单与群 @ 无绕过：`isAllowedPrivate`（bridge.js:217-222）要求 `message_type==='private'` 且命中名单；`isAllowedGroup`（:225-230）要求群在名单；`atMe` 空 `selfUin` 一律 false（bridge.js:197-199）——群路径在 `selfUin` 未配时只记不答，安全默认成立。
- photos/stickers 远端文件名路径安全在位：`safePhotoName`（photos.js:91-100）剔分隔符/`..`/前导点/超长；`loadStickers` 拒绝 manifest 里带路径分隔符的 `file` 并做解析后前缀复核（stickers.js:85-94）；收图域名白名单 `isTrustedImageHost`（photos.js:109-119）；发图白名单 `filterImageSources` + `underDir`（photos.js:190-224）。
- 群流常数与档位表一致：窗 8 分钟（index.js:940）、缓存帽 20（:941）——说明书附录两行均标「约定」档，出处 `docs/group-participation.md`，合规。
- pending.json/heartbeat/lastEventAt 原子写形态在位（tmp+rename，tmp 带 pid+时刻）。
- 已知遗留未重复报：发件侧无册反例（v2 议题）、G-2 未开工（路线图位置）均未列入。

---

## 发现清单（按严重度排序）

### R1B-01 | P1 | index.js:717（关联 :692、:729、:733）

**问题**：`refreshListCache` 引用了未定义的 `st`，每次刷新必然抛 `ReferenceError`，2026-11-29 热修（清单缓存）整体失效：设置页会话/工作区清单**永远为空**，且每次 `/status` 轮询都触发一次全量后台刷新——热修要治的病被自己的残留行打了回去。

**证据**：

```js
// index.js:716-718（refreshListCache 体内）
wsRowsOut = wsRows
listCache = { at: Date.now(), ready: true, sessions: st.sessions ?? [], workspaces: wsRows }   // ← 717：st 未定义
listCache = { at: Date.now(), ready: true, sessions: labelledOut, workspaces: wsRowsOut }      // ← 718：新赋值，永远执行不到
```

`st` 全文件仅一处定义：index.js:729 `const st = buildStatus()`，在 `/status` 路由的箭头函数闭包内；`refreshListCache`（:579-724）是其兄弟函数，取不到它。第 717 行求值即抛 `ReferenceError: st is not defined`，被外层 catch（:719-720「刷新失败保留旧缓存」）吞掉，第 718 行永不执行 → `listCache` 永远停在初值 `{ at: 0, ready: false, ... }`（:569）。连带：内层 catch :692 `st.sessions = []` 同病（内层 try 一旦失败，catch 自身再抛，掩盖原始错误）。后果链：client.js:178 每 5 秒轮询 `/status` → index.js:733 `if (!listCache.ready || ...)` 永真 → 每次轮询 `setImmediate(refreshListCache)` → `sessionController.list` + 至多 20 个冷会话 `readSession`（解压会话日志头）全量跑一遍——正是 :730-732 注释里「1.2GB 会话库上秒级到分钟级」的那件事，从请求路径挪到了每 5 秒一次的后台常态。设置页两个勾选 UI（目标会话单选 client.js:285-299、工作区隔离勾选 :374-392）永远空态。

**建议修法**：删 717 死行（保留 718）；:692 改 `labelledOut = []`；可在 `/status` 回包里带 `listCacheState`（ready/at）让设置页可观测「清单是旧是空是错」。

**置信度**：确证（控制流逐行跟过；`st` 的作用域已全文件核过）。

### R1B-02 | P1 | index.js:1181（定义 :523；调用 :1193/:1221/:1904）

**问题**：`writeLastEventAt` 调用了 `apply()` 内定义的 `atomicWriteJson`，而它自己住在模块级 `createBridge` 里——每次调用抛 `ReferenceError`，被自家空 catch 吞掉。**`lastEventAt.json` 从未落过盘**，v0.9.0「掉线补抄跨重启」特性整体失效，且零日志痕迹。

**证据**：

```js
// index.js:523 —— 定义在 apply() 体内（apply 起于 :323，止于 :831）
function atomicWriteJson(file, obj) { ... }

// index.js:1179-1183 —— createBridge（模块级，:913 起）体内
const writeLastEventAt = (at) => {
  try {
    atomicWriteJson(lastEventAtFile, { at }) // 原子写（批 D5）：撕裂的 lastEventAt 会让停机窗私聊永不补抄
  } catch {}
}
```

`atomicWriteJson` 全文件共 3 处出现：定义 :523、使用 :756（`/config` 路由，在 apply 内，合法）、使用 :1181（**作用域外**，JS 运行时抛 `ReferenceError`，被 :1182 空 catch 吞）。三个调用点全部失效：`bumpLastEventAt` 的 10 秒节流落盘（:1189-1195）、WS 重连消费窗口后的落盘（:1218-1222）、`dispose()` 的停机落盘（:1904）。后果：重启/热重载后 `readLastEventAt()`（:1170-1178）恒 null → `lastEventAt = Date.now()`（:1184）→ onOpen 时 `gap ≈ 0`（:1211）→ 停机窗口里来的私聊**永不补抄**。README「补真记忆跨重启（v0.9.0）」一节（README.md:302-311）与 package.json 描述承诺的正是这个特性。与 seen.json 的 2026-11-28 并账修复同期的批 D5 原子写，在这里因为跨作用域而整段空转。

**建议修法**：`atomicWriteJson` 提升为模块级函数（或把 tmp+rename 内联进 `writeLastEventAt`）；空 catch 改为至少 `log` 一行——「失败可见」是本仓自己的验收纪律，落盘失败静默等于没有落盘。

**置信度**：确证（定义/使用/调用点全文件 grep 核过；JS 作用域规则无歧义）。

### R1B-03 | P2 | index.js:118-124（读面：:331/:1025/:1172/:149）

**问题**：桥的全部 JSON 读路径不剥 BOM——全家唯一没接「批 D2」修复的插件；config.json 带 BOM → 静默按 `{}` 起步 → 白名单空 → 桥待机，与「文件在但读不出 = 事故，必须响」的体检判据相悖。

**证据**：

```js
// index.js:118-124 —— readJson，桥的通用读口
function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) ?? fallback
  } catch {
    return fallback
  }
}
```

同仓惯例（grep 实证）：dsh-remember `core/protocol/io.js:61-62`、`lib/store.js:38-39`、dsh-body `index.js:371-378` 均有「BOM 剥离（批 D2）：记事本存一次带 BOM 的配置，JSON.parse 就炸」同款修复；说明书 §七 明文「config.json（数据目录，无 BOM UTF-8——PS 5.1 的 UTF8 带 BOM 会炸 JSON.parse，三次事故家族）」。桥走 `readJson` 的：config.json（:331）、seen.json（:149/:161）、package.json（:115）；不走 readJson 的 pending.json（:1025 JSON.parse）与 lastEventAt.json（:1172）同样不剥。2026-11-28 全插件体检给桥补的是 pending.json 的「留证+亮灯」（:1016-1044），config.json/seen.json 的坏读仍是静默 `fallback`——BOM 或半截 JSON 的 config.json 落进来，日志只有 :372 一句「白名单是空的」，与真·没配无法区分。

**建议修法**：`readJson` 统一剥 BOM（`raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw`，对齐批 D2）；config.json「存在但解析失败」时按 pending.json 同款留证+亮灯+空配置起步，日志点名「配置文件读不出」而非「白名单是空的」。

**置信度**：确证。

### R1B-04 | P2 | index.js:1045-1055（对照 ：156-183 的 seen 修法）

**问题**：pending.json 双实例/HMR 并发无钉——`writePendingFile` 整快照覆盖写（本实例全量 map），不读盘并账；双实例窗口内 A 实例的挂起可被 B 实例的一次写盘抹掉，「等着回的话」丢主。seen.json 在 2026-11-28 已修同款问题，pending 没跟上（十二查 #12：修复必须带并发钉）。

**证据**：

```js
// index.js:1045-1055
const writePendingFile = (p) => {
  if (!pendingFile) return
  try {
    // 原子写：pending 坏了 = 挂起全丢 = 回话没主（跟 config/heartbeat 一个待遇）
    const tmp = `${pendingFile}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), items: p.entries() }))
    renameSync(tmp, pendingFile)
  } catch { /* 存不上就存不上，挂起还在内存里活着 */ }
}
```

`p` 是本实例 `PendingReplies`（onChange 直通，bridge.js:373-381），`p.entries()` 只含本实例内存态。对照 seen.json 的修复注释（index.js:157-159：「双实例不丢账（2026-11-28 审核修复）：先读盘，把另一实例在这边 5 秒重读窗内刚记的 key 并进来再落盘。以前整盘写回本实例缓存」）——pending 仍是「以前」的写法。双实例是本仓实测存在形态（seen 修复注释、README 隔离节都按双实例设计）。时序：A `mark` m1 → 盘 = {B初态 + m1}；B `mark` m2 → B 的 map = {B初态 + m2}（不含 m1）→ 整盘写回 → **m1 从盘上消失**；A 随热重载 `dispose` 后 m1 只剩将死内存——正是 :1012-1013 注释「热重载/重启不让等着回的话跟着实例一起没掉」要防的事。附：seen.json 的读-并-写本身也非原子 RMW（A 读、B 写、A 写的亚秒交错仍可丢账，窗口远窄于修复前），同类但低危；messageLog `trim` 与另一实例 append 交错可丢一行消息流，同类低危。

**建议修法**：`writePendingFile` 改读-并-写：按 key 合并盘上条目（同 key 以 `savedAt`/`at` 新者胜），或按 dsh-remember `claimInstance`（store.js:232-233）惯例加实例锁，把 pending 归单实例写。顺手给 seen/messageLog 的 RMW 补同一把锁即闭环。

**置信度**：确证（写路径逐行跟过；并发窗口为双实例时序，单机 HMR 可复现类）。

### R1B-05 | P2 | index.js:184-202（save ：154-183）

**问题**：seen.json 热路径每条消息全量读盘+全量并账+全量写盘，外加每次全键清扫——群活跃时 IO 与 CPU 随消息量线性三次摩擦（读、写、扫），是桥最热的路径。

**证据**：

```js
// index.js:184-202（节选）
const seenFn = function seenRecently(mid, now) {
  const map = load()
  let dirty = false
  for (const k of Object.keys(map)) {          // ← 每条消息全键清扫 O(n)
    if (now - Number(map[k]) > SEEN_MS) { delete map[k]; dirty = true }
  }
  if (map[mid] !== undefined && ...) { ...; return true }
  map[mid] = now
  deletedAt.delete(mid)
  save()                                        // ← 每个新 mid 落一次盘
  return false
}
```

`save()`（:154-183）每次：`readJson(file)` 全文件读+parse（:161）→ 全键并账（:163-171）→ `writeFileSync` 全量 JSON + rename（:177-179）。触发面：每条放行消息（私聊 ：1429、群 ：1523、补抄 ：1271）首见必 save。10 分钟窗（SEEN_MS）内消息越多，单条成本越高（n 增长），稳态为「每条消息 = 1 全读 + 1 全写 + 2 次 O(n)」。对照同文件 messageLog：append-only + 每 100 行才裁一次（:294），差两个数量级。

**建议修法**：save 节流（500ms 防抖或攒 N 条批量落盘，unsee 路径立即落）；过期清扫只在跨过 SEEN_MS 边界时做（或按最旧 key 惰性删）；更彻底的对齐仓内风格是 JSONL 追加 + 启动重放，但这属于结构改造，节流即可解痛。

**置信度**：确证。

### R1B-06 | P2 | index.js:1691-1697 / :1730 / :1745-1795（联动 bridge.js:416-456）

**问题**：echo 时序竞态——若宿主在 prompt 尚在队列（未开轮）时就回显 `user/message`，我们「证实过的」递话会在**别人轮的中途**登记资格并立发送闸旗；该轮首步 `claimOwed` 吃走我们的挂起，该轮 `turn/end` 因 `sawPrompt=true` 放行——**别的轮的正文按我们挂起的门发出**（GUI 小结/环境更新进她的 QQ，串台/冒名）。

**证据**（路径逐行跟过）：

```js
// index.js:1691-1697 —— user/message echo：verified 即立旗 + 资格入队
if (bound && pending.isVerified(bound)) {
  sawPrompt = true
  reOwe(bound, false)
  ...
}
// index.js:1730 —— 任意轮（含 GUI/环境轮）的 assistant 首步
if (!turnPendingMap.has(turn) && owedReplies.length) claimOwed(turn)
// index.js:1748-1749 —— turn/end 读走旗
const hadPrompt = sawPrompt; sawPrompt = false
```

我们的 echo 带 rpcId，`isVerified` 为真（2026-11-28 修复后的正确语义）——问题不在认证，在**时机**：`sawPrompt` 是单布尔、`owedReplies` 是无主队列，echo 落在谁的轮里，旗和资格就归谁。v0.8.7 资格闸防的是「没资格的轮」（echo 没到），2026-11-28 修复防的是「冒名的 echo」（假前缀）；「真 echo 来早了」这一格两个闸都不设防。触发前提：宿主 echo 时机 = 入队时刻而非开轮时刻——`mode:'queue'` 下实际时机静态不可证（注释 ：1494-1496 只证了「echo 可能早于 prompt 返回」，未证 echo 与轮的相位关系），故标待核。若宿主确实开轮时才回显（推测的主行为），本条不触发。

**建议修法**（无论时机如何都成立的钉）：`sawPrompt` 改按 turn 记账（`Map<turn, true>`，turn/end 取本转的旗）；`claimOwed` 只在「本转的 user/message echo 已被 bindTurn 回执过」时认领（给 bindTurn 回执记 turn 关联，echo 未关联本转则本转首步不认领）。

**置信度**：待核（代码路径确证；触发时机依赖宿主行为，测试面无覆盖）。

### R1B-07 | P3 | lib/bridge.js:367（key 形状 ：392）

**问题**：`PendingReplies` 构造器恢复 seq 时解析错位——key 是 `q-<now>-<seq>`，代码取 `split('-')[1]`（时间戳段）当 seq。重载后 `this.seq` 被顶成 13 位时间戳，此后新 key 变 `q-<now>-<13位数>`。

**证据**：

```js
// bridge.js:392  key = `q-${now}-${++this.seq}`
// bridge.js:367  const n = Number(String(item.key).split('-')[1])   // ← [1] 是 now，不是 seq
```

唯一性未破坏（时间戳单调、跨实例 pending 无并账故无碰撞），功能无损；但与「接着 seq 往下数」的意图不符，key 无谓膨胀。**建议修法**：`split('-')[2]`。**置信度**：确证。

### R1B-08 | P3 | client.js:24-41（使用 ：59/:297/:318/:335）

**问题**：样式表 `C` 无 `meta` 键，四处 `style: C.meta` 传 `undefined`——折叠区提示、目标会话空态、token 配置状态、自测提示四块文字裸样式（React 不炸，纯观感）。

**证据**：`C` 定义（client.js:24-41）含 wrap/h2/sub/card/cardTitle/kv/k/v/row/input/area/mono/btn/err/ok/label 十七键，无 meta；:59、:297、:318、:335 引用 `C.meta`。**建议修法**：补 `meta: { ...C.label, fontSize: 12 }` 或改引 `C.label`。**置信度**：确证。

### R1B-09 | P3 | onebot.js:183-190 / stickers.js:140-143 / bridge.js:405-409（对照 index.js:1714-1719）

**问题**：死代码与注释漂移三件——① `sendPrivate`/`sendGroup`（onebot.js:183-190）全仓零调用（含测试/冒烟）；② `stickerSegments`（stickers.js:140-143）仅测试存活；③ `bindTurn` 的注释仍承诺「等同一条线的 turn/start 来认（bindTurnStart）」（bridge.js:409），但 index.js 的 `turn/start` 分支显式不认领（index.js:1714-1719「不在这里认挂起」），`bindTurnStart`/`takeAwaiting`/`dropTurn` 均仅测试存活——注释描述的机制已断线，读代码的人会按注释理解认领时序。

**证据**：grep 全仓（源码+test+tools）：`bindTurnStart` 生产调用 0、测试调用 8；`takeAwaiting` 生产 0、测试 14；`dropTurn` 生产 0、测试 1；`sendPrivate\b`/`sendGroup\b`（词边界）0。README.md:390-391 已声明 `groupContextBlock`/`groupContextLive` 为备用件（这条有档，不算漂移）。**建议修法**：`bindTurn` 注释改为「turn 认领走 assistant 首步 claimOwed / turn/end turnPendingMap，bindTurnStart 已退役」；退役函数加「测试专用」标注或移入 test 侧。**置信度**：确证。

### R1B-10 | P3 | index.js:1518（查重在 ：1522-1526）

**问题**：群日志先于查重——协议端重发/双实例时，同一条群消息的「群 <群号> · <用户>：<原文>」日志打两遍。消息流侧 2026-11-16 已把查重提前（:1519-1521 注释自述「连消息流都不重复记」），日志漏了同款。

**证据**：

```js
// index.js:1517-1526
if (isAllowedGroup(ev, cfg.allowGroups)) {
  log(formatGroupLog(ev, text))            // ← 1518：先打日志
  ...
  if (midG && seenRecently(midG, Date.now())) { log(`重复事件跳过...`); return }  // ← 1523：后查重
```

**建议修法**：`log(formatGroupLog(...))` 挪到查重之后。**置信度**：确证。

### R1B-11 | P3 | index.js:974-1005（删缓存在 ：976-977）

**问题**：群流结算失败即丢缓存——`flushTopicFlow` 先删 `topicFlowCache`/`topicWindows` 再 prompt；prompt 失败 catch 只 `pending.fail`+log，窗内至多 20 条群流无重试、无留证；`targetSessionId()` 为 null 时整窗丢弃（:980-983）。「仅供知悉 + 沉默合法」语义下丢流可接受，但「失败可见」只在日志层兑现，与「宁可漏、不可吵」的姊妹原则（失败要留痕可查）不完全对齐。

**证据**：

```js
// index.js:975-978
const cache = topicFlowCache.get(String(groupId))
topicFlowCache.delete(String(groupId))       // ← 先删
topicWindows.delete(String(groupId))
if (!cache || cache.length === 0) return
...
} catch (err) {
  pending.fail(key)
  log(`群流递送失败（群 ${groupId}）：${err?.message ?? err}`)   // ← 只留日志，缓存已没了
}
```

**建议修法**：失败路径把 cache 落一份 `flow-failed-<ts>.json` 留证（或放回缓存让下一窗重试一次）。**置信度**：确证。

### R1B-12 | P3 | dsh-qq-bridge/README.md:71/:82/:110/:130/:184；test/group-flow.test.mjs:8-10

**问题**：分享面隐私——桥的 README 与测试夹具含私人昵称、QQ 形号码与一句聊天原话，而本仓将随 GitHub 公开。具体（报告中一律占位）：README 私聊册注释与示例行含私聊对象昵称与一句原文（:71、:82）；群友昵称两处（:110、:130，含一处进示例命令）；:184 昵称+一句原话转述；group-flow.test.mjs 夹具含 `<QQ>` `<群号>` `<昵称>` 形真值（:8-10），bridge.test.mjs 部分夹具同群号。share-check 脚本说明书十二标注 TBD 未写——落地时应把 README 示例与测试夹具纳入扫描面（正文正则扫得到这些，但 §十二口径是「私人昵称/聊天原文不进文档」，属清扫项）。

**建议修法**：README 示例统一 `messages-private-<QQ>.jsonl`/「同伴」/「群友甲」占位（群号已是 `111111111` 形占位，保持）；测试夹具号码改 `10001`/`20002` 形占位（断言不受影响）。**置信度**：确证（内容在盘上可查；本报告不复制字面量）。

---

## 测试盲区

1. **/status·refreshListCache 链路零覆盖**——R1B-01 的存活根因。路由要宿主 `webServer.register`，冒烟（tools/smoke.mjs）与单测都没盖设置页半边；client.js 整文件零测试。建议：`refreshListCache` 抽出可注入 sessionController 的纯函数补测，或冒烟里假一个 webServer 走一遍 `/status`。
2. **lastEventAt 落盘零覆盖**——R1B-02 的存活根因。backfill.test.mjs（3 例）只测 `onOpen` 挂点契约（回调一次/抛错不炸/缺省不炸），不测「窗口消费后盘上有数」「dispose 后盘上有数」。
3. **并发钉缺失**——pending.json 双实例互写、seen.json RMW、messageLog trim×append 交错，均无测试。十二查 #12「21 个测试文件无一并发钉」的教训在桥的测试面仍成立（seen 的 2026-11-28 修复本身也没有回归钉，只有注释）。
4. **BOM/坏文件家族**——config.json/seen.json 坏读、带 BOM 文件、pending.json 坏文件的「留证+亮灯」路径（index.js:1027-1043）均无测试触发。
5. **onebot 看门狗**——`watchdogTick` 的静默→探测→判死→重连链路（onebot.js:118-141，2026-11-15 补的半开连接活性逻辑）无测试；backfill.test 只盖 open/close 挂点。
6. **deliver 全链路**——发图白名单拒绝路径（filterImageSources 拒绝→日志→文字照发）无端到端；点名闸/串台改道/自言自语闸只有纯函数单测，`turn/end` 全链（攒正文→认领→闸→deliver）没有一条端到端用例。
7. **群流失败路径**——flushTopicFlow 的 prompt 失败与无目标会话丢弃（R1B-11）无测试；group-flow.test.mjs 三例只盖happy path（开窗/合并/20 条帽）。

## 改进建议

1. `writePendingFile` 读-并-写（同 seen 2026-11-28 修法）或按 dsh-remember `claimInstance` 惯例加实例锁（R1B-04 修法的两个选项，推荐前者，改动面小）。
2. seen save 节流 + 清扫降频（R1B-05）。
3. `readJson` 剥 BOM；config.json 坏读按「事故必须响」亮灯（R1B-03）。
4. `atomicWriteJson` 提模块级；`writeLastEventAt` 失败记日志（R1B-02 顺手项）。
5. `sawPrompt`/`claimOwed` 按 turn 记账，把 echo 时序从「运气」变成「结构」（R1B-06）。
6. 家目录口径与文档对齐：`SHIHAI_HOME ?? DSH_HOME` 目前只有 dsh-remember 的 exam 工具认（tools/exam/dynamic.mjs:22、run.mjs:29），四个插件运行体一律 `DSH_HOME ?? ~/.dsh`——说明书 §七「家目录：SHIHAI_HOME ?? DSH_HOME 兼容」与代码面不符：要么四包统一加 `SHIHAI_HOME`（给骨架不给家的正路），要么说明书追记勘正（十二查 #5）。
7. 设置页补 `groupFlow` 勾选框：VALIDATORS 已收（report.js:53）、README 有档（README.md:441），唯 client.js 表单没这个键——现在只能手改 config.json。
8. 退役纯函数集中标注「测试专用」；`bindTurn` 注释与 turn/start 现状对齐（R1B-09）。
9. 群流结算失败留证（R1B-11）。
10. 进程内小账的老龄清扫：`turnPendingMap`/`turnTexts` 在 turn 异常中止（宿主报错、abort）时无兜底清扫，慢泄漏（量级小，量：每失控 turn 一条）；`pokeBackAt`/`deletedAt` 已有自清可抄。

—— 报告完（12 条：P0×0 · P1×2 · P2×4 · P3×6；确证 11 · 待核 1）

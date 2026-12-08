## 结论

**审核对象与纪律**：只读审核 `shell/sessions.mjs`（全文 8157 字，一次读完）与 `shell/agent-loop.mjs`（20967 字，offset 0→12000→末尾，三段读完）。全程仅用 `fileInfo / listDir / grepFiles / readFile`，**未修改任何文件、未写入任何数据**。行号说明：`sessions.mjs` 行号来自 `grepFiles` 的逐行命中（确切）；`agent-loop.mjs` 的 readFile 不回行号，故用「函数名 + 逐字摘录」定位，行号一律标 `≈` 并注明为估算——**这是本次报告的已知精度缺口**。

**未读、因而无法断言的文件**（相关结论一律降级/标未决）：`responder.mjs`、`model-channel.mjs`、`estimate.mjs`、`tools.mjs`、`web.mjs`。

---

### 高

**H1｜幂等去重窗口随压缩一起被遮蔽掉——「投影遮蔽」与「幂等去重」直接冲突**
- 证据（判重读的是**遮蔽后**视图）：`shell/sessions.mjs:152` `function deriveRows(sid)` → `:160` `const rows = h.rows.filter((r, i) => i > foldIdx || (i < foldIdx && (Number(r.at) || 0) > (Number(fold.coversAt) || 0)))`；`agent-loop.mjs` `handleEventInner` 内：`const pre = sessions.deriveRows(sid)` 紧随 `if (pre.rows.some((r) => r.kind === 'user' && r.event?.id === event.id)) { return {... code: 'DUPLICATE_EVENT' ...} }`。
- 后果：一旦压缩发生，被折叠的 user 行不在 `deriveRows` 结果里，同 `event.id` 的重放**不再被判重** → 双轮、双落账。而摘要只留文本（`compress` 里 `if (r.kind === 'user') return \`她收到：${r.text}\``，`event.id` 不进摘要），幂等证据永久丢失。头注承诺的「同 event.id 的 user 行已在账 = 跳过，防重放双轮」在折叠后失效。
- 触发面现实性：断供期 `outage.respond({event, sid})` 路径、以及外部重投（QQ 重试）都会重放同 id。

**H2｜FIFO 串行键与 sid 不同源（原始串 vs 规范化+截断）→ 同一本账可被两条队列并行写**
- 证据：`agent-loop.mjs` `handleEvent` 内 `const key = \`${event?.channel ?? ''}:${event?.scene ?? ''}\``；而 `shell/sessions.mjs:33-40` `sidFor` 做三重改写：`raw.replace(/[^A-Za-z0-9._-]/g, '_')`、`` `${channel}-${String(scene).replace(/:/g, '-')}` ``、`.slice(0, 120)`。
- 后果：`scene='a:b'` 与 `scene='a-b'`（或任一含非白名单字符的 scene、或 channel 含 `:`/非法字符、或总长 >120 被截断）→ **不同 key、同一 sid**，两个 FIFO 队列并行跑同一本账 → 历史交错，恰是该 FIFO（注释：「防『两条消息同进模型、后返回的先落账』的历史交错」）要防的事。`validateEvent` 只约束 `scene`，**`event.channel` 值域未校验**，把碰撞面留开。
- 反向不成立：同 sid 必同 key 不保证，同 key 必同 sid 成立 → 单向泄漏。

**H3｜压缩链自身无分片：超长册「压不动」死锁**
- 证据：`agent-loop.mjs` `compress` 内 `const transcript = prevChain + rows.map(...)`，其中**只有工具回执有截断**：`typeof r.receipt === 'string' ? r.receipt.slice(0, 200) : JSON.stringify(...).slice(0, 200)`；user/assistant 行全文入口（`return \`她收到：${r.text}\``）。随后 `const sum = await channel.call({ system: SUMMARY_PROMPT, history: [{ role: 'user', content: transcript }], tools: [] })`。
- 后果：水位超线 → `compress` → 摘要请求本身超窗 → `CONTEXT_WINDOW_EXCEEDED` → 上抛到外层 catch（`compress` 内无重试/无分段/无截断兜底）→ 该册**永久无法回话**。`thresholdRatio` 越低越容易撞（保留越长 transcript 越长）。这与 `compress` 头注「摘要失败 = 真话上抛」一致，但真话上抛的实际后果是这本册子死锁，不是可恢复失败。

---

### 中

**M1｜`coversAt` 取「最后一行」的 at，而非「最大 at」——显式回填时间戳可在保尾窗里复活已折叠行**
- 证据：`shell/sessions.mjs:142` `const full = { at: Math.max(Date.now(), lastAt + 1), ...row }`——`...row` 在 `at` **之后**展开，调用方显式传的 `at` 会覆盖单调闸；同文件 `:136-138` 注释自认此路径存在（「显式带 at 的行（应答器补记原话时刻）尊重语义时刻」）。`agent-loop.mjs` `compress`：`sessions.markFold(sid, { summary: sum.text, coversAt: covered[covered.length - 1]?.at ?? 0, keepTail })`。
- 后果：`covered` 是 `rows.slice(0, rows.length - keepTail)`，其尾行 at **不保证是最大值**。若中间有回填的较早 `at` 排在尾部（或跨行乱序），`coversAt` 取小 → 下次 `deriveRows` 的 `(Number(r.at)||0) > (Number(fold.coversAt)||0)`（`:160`）把一批本应被遮的旧行**重新投影进上下文**（且与 fold.summary 重复计 token）；取大 → 保尾行被误遮（丢上下文）。分级：若 `responder` 确实带显式 `at` 回填（`agent-loop.mjs` 头注：「应答器补记原话时刻」），**此条升为高**——但 `responder.mjs` 我未读，**拿不准回填频率**。

**M2｜崩溃收尾幂等闸只看「最后一行」，而收尾判据看「最后一条非 system 行」——失败轮 + 重启会累积 interrupted_turn 行**
- 证据：`shell/sessions.mjs:113` `const alreadyClosed = lastAny?.kind === 'system' && lastAny?.sub === 'interrupted_turn'`（`lastAny` = 真最后一行）；`:115-118` 的 `last` 是**跳过所有 system 行**倒扫出的用户/工具行：`for (let i = rows.length - 1; i >= 0; i--) { if (rows[i]?.kind !== 'system') { last = rows[i]; break } }` 后 `if (!alreadyClosed && last && (last.kind === 'user' || last.kind === 'tool'))`。
- 反例（失败轮）：`agent-loop.mjs` catch 分支落 `sessions.append(sid, { kind: 'system', sub: 'note', text: \`这一轮没回上（${code}）：${note}\` })` —— 账尾是 `... tool / system(note)`。下一进程 `open` 时 `alreadyClosed=false`（尾行是 note），`last` 二次扫描跳过 note + 疑似 interrupted_turn 命中 `tool` → **再补一条 interrupted_turn**。每「失败一轮 + 重启一次」+1 行；进程内 `open_` 缓存（`:130` `open_.set(sid, handle)`）只挡住同进程重复。
- 后果：账面出现多条「上一回合中途被打断」话术（Web 按账序重放会重复显示）；`lastAny` 与 `last` 两套判据不自洽是根因。

**M3｜压缩链对工具行的两处实质破坏：keepTail 单位不一致 + 孤儿 tool_result 被丢弃**
- 单位不一致证据：保尾按**行数**（`agent-loop.mjs` `compress`：`const covered = rows.slice(0, rows.length - keepTail)`；`sessions.mjs:170` `coversAt: Number(coversAt) || 0` 只存时间），遮蔽按**时间**（`:160`）。两套度量作用在同一投影上，边界会切在 `assistant(toolCalls)` 与其 `tool_result` 之间。
- 破坏一（语义失真，低→合入本条）：`rowsToHistory` 的 `closeOpen()` 会给断裂调用补占位 `content: JSON.stringify({ ok: false, note: '（该工具调用被中断，无回执——历史修复占位，账本原样保留）' })` —— 模型被告知「工具调用被中断」，真实原因是「被压缩折叠」，与事实不符。
- 破坏二（真丢行，中）：同函数 `if (!open || !open.has(String(m.toolCallId ?? ''))) continue // H3 修：孤儿 tool_result（前导 assistant 已折叠）——丢弃` —— 保尾窗里被保住的 tool 行，若其前导 assistant 落在 `covered` 内，**整条回执从上下文静默消失**（账上还在）。这正是「keepTail 对工具行的实际影响」的负向答案。
- 另：`markFold` 写了 `keepTail` 字段（`sessions.mjs:165-172`），但 `deriveRows` **从不读 `fold.keepTail`** → 纯观测字段，压缩边界无法从账上复现。低。

**M4｜水位按 `channels[0]` 的窗口算，但真正发请求的通道可由 `prefer` 换成别的 → 窄窗通道裸发超窗**
- 证据：`measure` 内 `const cfgCh = cfg.channels[0] ?? {}`（注释自认：「chain 各条同族量级，取主通道口径」）→ `shouldCompress(est, cfgCh.contextWindow, cfgCh.maxTokens, threshold)`；而调用处是 `channel.call({ system, history: m.history, tools: ..., prefer })`，`prefer` 来自 `channelPref(sid)`（册级偏好通道），`compress` 的摘要调用更是**不带 prefer**。
- 后果：册绑到窄窗通道时，`thresholdRatio` 判定用的是宽窗 → 绕过 §0.10「不许裸发超窗请求」。这是「假设同族量级」在册级路由落地后的失效点。

**M5｜图片管线：每次 `measure` 重新读盘解码，无缓存；只限张数不限字节**
- 证据：`measure` 内 `const maxImages = Math.max(1, Math.min(4, Number(cfg.images?.maxInContext) || 2))` + `const history = rowsToHistory(rows, imageOf, maxImages)`
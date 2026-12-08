## 结论

审核完成。两个文件全文已读（`model-channel.mjs` 28,072 字分三段读完，`estimate.mjs` 4,099 字全文），并交叉 grep 了消费点。**先给一句总结：failover 链的 IGNORE/TIMEOUT 边界基本正确，但 DSML 退化路径只覆盖了一条分支，预算闸的调用点数量与设计口径不符，且通道层完全不知道窗口预算。**

---

### 一、failover 链边界（TIMEOUT 可切 / IGNORE 不切）

**A1【高】上层取消（abort）与超时无法区分，取消后仍会切通道、烧 key、记熔断**
- 证据：`attemptWithKey` 内 `const ac = new AbortController()` → `res = await adapter({ ch, cred, ...input, signal: ac.signal, fetchImpl })`；适配器内 `if (signal?.aborted) return { ok: false, code: 'TIMEOUT', truth: '模型响应超时——H1 修：曾误标 ABORTED…' }`。
- 说明：此处 `signal` 是自建的 `ac.signal`（只有超时/墙钟会 abort），`...input` 里的上层 signal 被覆盖。结果：上层已取消的请求被记成 `TIMEOUT`（不在 IGNORE_CODES 里）→ `restChannel()` 上熔断 + `switched++` 切下一通道，取消语义被放大成"整条链烧一遍"。
- 旁证死码：`IGNORE_CODES` 含 `'ABORTED'`，但全文**无任何路径产出 `ABORTED`**——该码已成文档残留。

**A2【中】IGNORE 上抛时不会清除已有的 outage 旗标（语义混叠）**
- 证据：IGNORE 分支 `if (IGNORE_CODES.has(r.failure.code)) { throw new ChannelError(...) }` 完全不碰 `outageOn`；恢复只在成功分支 `if (r.ok) { if (outageOn) { outageOn = false; onRecover?.() } }`。
- 说明：全链断供后，下一轮若因 `CONTEXT_WINDOW_EXCEEDED` / `INVALID_REQUEST` 被 IGNORE 上抛，壳仍按"断供"走规则应答，真实病因（请求太大/形状病）被掩盖。

**A3【中】`breakerMinutes = 0` 时熔断形同虚设，死通道每回合白烧**
- 证据：`const until = now() + (base > 0 ? base + extend : extend)`；`if (base > 0 || extend > 0) breakerUntil.set(ch.name, until)`。base=0 且无 Retry-After → 不 set → `resting()` 永远 false → 死通道每轮都排在前列被重试。
- 未决：`cfg.breakerMinutes` 默认值在 `config.mjs`（22,227 字节，**我未读该文件正文**），无法判定是真风险还是理论风险。

**A4【中】key 池失败不告知"是哪一把"，清凭只清池首**
- 证据：`KEY_LEVEL_CODES = new Set(['AUTH','QUOTA','RATE_LIMIT','EMPTY_RESPONSE'])`；`attemptWithRetry` 内 `const r = await attemptWithKey(ch, cred, input, deadlineMs)` 遍历 pool，失败只回 `lastFailure`；`call()` 内只 `credentials.clear(ch.credential)`（grep 确定行号：`model-channel.mjs:576` 与 `:582`）。
- 说明：401 若发生在 `keyPool` 第二把，那把失效 key 仍留在 `credentials.json`，下轮继续试；池首若本来是好的，反而被误清。

**A5【中】`EMPTY_RESPONSE` 归类自相矛盾（注释 vs 代码）**
- 证据：紧邻注释写「端点/模型级故障（EMPTY_RESPONSE/SERVER/TIMEOUT/TRANSPORT——200 都回来了…）**立即跳出池循环**」，但代码 `KEY_LEVEL_CODES` 明确含 `'EMPTY_RESPONSE'`。
- 说明：代码行为 = 对着"回 200 但空内容"的病端点把整池 6 把 key 全烧一遍（每把还各重试 5 次），恰是三修注释要防的事。

**A6【低】"全都歇着赌链首"实际可能赌的是备选**
- 证据：`candidateOrder()` 中 active 备选被 push 到 `order[0]`，其后 `const live = order.filter((c) => !resting(c)); if (live.length) return live; return [order[0]] // 全都歇着——赌一把链首`。
- 说明：active 驻留期间 `order[0]` 是备选而非 `channels[0]`，注释与行为不符（行为仍确定，非错误，仅文档失真）。

**A7【低】`deadlineMs` 已过期仍给 2s，且不随通道推进修正**
- 证据：`const remainMs = deadlineMs > 0 ? deadlineMs - Date.now() : REQUEST_TIMEOUT_MS`；`timeoutMs = Math.max(2_000, Math.min(REQUEST_TIMEOUT_MS, remainMs))`。墙钟已过 → remainMs 负 → 仍 2000ms；`input.deadlineMs` 在整条链上固定不变。

---

### 二、凭据引用解析（credentialRef → credentials.json）

**B1【中】AUTH 分支两套写法不一致：deepseek 置旗 + 回调，openai 只清凭**
- 证据：`if (r.failure.code === 'AUTH' && ch.api === 'deepseek-account') { … outageOn = true; onOutage?.('AUTH', …) } else if (r.failure.code === 'AUTH') { if (credentials.clear(ch.credential)) log(…) }`。
- 说明：openai 通道全池 AUTH 清空后不置断供旗，壳不会走规则应答，继续每轮回 401。

**B2【中】AUTH 置旗绕过 `raiseOutage` 的幂等保护**
- 证据：`outageOn = true; try { onOutage?.('AUTH', …) }` 直接赋值+直接回调，而 `raiseOutage` 内有 `if (outageOn) return`。同轮多通道 401 → `onOutage` 被重复调用（落盘/日志重复）。

**B3【中】`onRecover` 失败被吞，盘上旗标永久残留**
- 证据：`if (outageOn) { outageOn = false; try { onRecover?.() } catch { /* 恢复回调出错不挡回话 */ } }`——先清内存再回调；回调抛错后内存已 false，`onRecover` 再不会被触发，`outage.json` 停在断供态。

**B4【低】`snapshot()` 回显 `credential` 键名**
- 证据：`credential: ch.credential, hasCredential: Boolean(credentials.channels[ch.credential])`。键名本身属配置面（零密钥纪律允许），但 `config.mjs:124`（grep）为 `credential: String(c.credential ?? '').trim() || credentialRef || name`——用户可直接把 key 填进 `credential` 字段，此时 `/status` 就把密钥漏出去。

**B5【未决】解析优先级只在注释与 grep 片段里见到，未验实现**
- 证据（grep）：`config.mjs:295`「解析优先级 credentialRef（yaml refs）→ credentials.json 本地条目 → 缺 fail-closed」；`:308` `if (ch.credentialRef && refs.get(ch.credentialRef)) continue`；`:317` `if (ch.api !== 'deepseek-account' && !ch.credentialRef && ch.credential === ch.name) continue`；`:318-322` 缺凭报错文案。
- 我**未读 config.mjs 正文**，这三行只证明"有优先级与 fail-closed"，未证 `refs` 解析与 `credentials.json` 合并无短路 bug。需另开一轮。

---

### 三、预算闸调用点覆盖完整性

**C1【高】实测消费点只有**一处**，与"三处覆盖"口径不符**
- 证据（grep 全仓 `estimateTurn|shouldCompress|waterRatio|estimateTok`，34 命中）：除 `estimate.mjs` 自身与 `test/estimate.test.mjs` 外，**唯一生产消费点是** `agent-loop.mjs:181` `const est = estimateTurn({ system, messages: history, tools: toolsSchema })` 与 `agent-loop.mjs:184` `const { ratio } = shouldCompress(est, cfgCh.contextWindow, cfgCh.maxTokens, threshold)`。
-
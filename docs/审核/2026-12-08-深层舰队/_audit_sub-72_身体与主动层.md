## 结论

**先说边界（不许自己给自己贴金）**：本轮在收尾前只完成了 8 个目标文件中的 **2 个**全文读取（`shell/proactive.mjs` 3318 字、`shell/proactive-intent.mjs` 8644 字）+ 2 次全仓 grep（`urge` 22 条、`body-events|bodyHost|dsh-body` 60 条上限）。**body-host.mjs、dsh-body/index.js、proactive-observer.mjs、proactive-decision.mjs、proactive-audit.mjs、urge-hook.mjs 一行未读**。因此任务书里的四个命题中，只有「意图账」这一条我已经读完整了；**「身体数据写入与注入面隔离」「主动决策十硬规则绕过面」「urge 灯单写者纪律」「观察器三新源只读性」= 未审，不出结论**。下面每条只写我手上真有证据的部分，行号凡未采集到就明说。

### 发现清单（无「高」——不是没风险，是我没取到足以定高的证据，不敢凑）

**中-1｜主动回话的说话人字段可被外部任意标注，且与 `origin` 强不一致（注入面）**
证据 A：`shell/proactive.mjs:53`（grep 命中行）
`from: String(task?.payload?.from ?? '').trim() || URGE_FROM, // 2026-12-07：来源可标注（子任务完成='子智能体'；缺省灯）`
证据 B：同文件 `event` 字面量里 `origin: 'self', // 灯是她自己家里的（originOfTurn 三档映射的 solo 档同款值）`（readFile 全文摘录，行号未采集）
问题：`URGE_FROM='心事灯'`（proactive.mjs:23）只是**缺省值**，`payload.from` 由任务对象决定——任何能给壳投递 `kind:'proactive'` 任务的路径都能让这条「她的回话」在会话账 user 行里署上任意名字。同时 `origin` 恒为 `'self'`，标注 2026-12-07 新增的「子智能体」来源时，`from` 说一套、`origin` 说另一套，下游（会话历史渲染、桥 deliver、originOfTurn 判档）以哪个为准没有单一口径。这是「注入不等于决定」原则（见账本 r_1v39e7rmtb73b）在壳侧的一个松动点：来路可标、但标完不交叉校验。
置信度：确证（字段与缺省逻辑在全文内可见）；影响面大小取决于谁可调 `run(task)`——**未核调用方**。

**中-2｜意图账 `created` 事件绕过状态机（手改/损坏时静默生效）**
证据：`proactive-intent.mjs` 的 `applyEvent`，`created` 分支原文
`if (ev.type === 'created') { intents.set(ev.intent.id, { ...ev.intent }) ... }`
对照：同函数 `transition` 分支专门加了「重放必须过状态机」的校验（原文注释：`// 二轮评审验收问题 2：重放必须过状态机——非法迁移（手改/损坏痕迹）跳过不执行，终态不复活` + `try { assertTransition(...) } catch { ... return }`）。
问题：修的是**迁移**面，**创建**面没修。`created` 事件的 `intent` 对象是整份 set 进去的，其自带 `status` 字段不做值域/枚举校验（不像 `validateDraft` 那样查 `source/reasonCode/action` 值域，见 proactive-intent.mjs:67-68）。所以手改一行 `created` 就能凭空落一个 `status:'approved'` 甚至 `'closed'` 的意图，跳过 pending 与全部迁移记录；也能塞任意 `dedupeKey`（压掉后续正常意图的合并语义）、任意巨额 `expiresAt`（永不过期，`expireDue` 收不走）。这是同一威胁模型下漏掉的一半。
置信度：确证（代码路径 + 与 transition 分支的对照都在已读全文内）。

**中-3｜观察器「零 urge 依赖」的结构钉只钉了 import，没钉语义复制；目标册可能分叉**
证据 A：`shell/proactive-observer.mjs:43`（grep 命中行）
`/** 目标册解析（urge-hook resolveScene 同款顺序——最近 qq-private 册；解析不出 = null）。 */`
证据 B：`shell/proactive-acceptance.test.mjs:58-60`
`assert.ok(!src.includes('parseUrge'), '观察器不 import 灯裁决器')` / `!src.includes('urgeStatePath')` / `!src.includes('urge-hook')`
问题：测试钉的是「不含这些字符串」，源码注释自己承认是 `resolveScene` 的**同款复制**（不 import，抄语义）。字符串钉全绿 ≠ 单一实现。两份 `resolveScene` 一旦漂移，观察器算出的 `target.scene` 与灯的目标册不是同一册 → 意图落到错的会话册（而 `dedupeKey` 含 `target.scene`，wrong scene 还会让去重键整体错位）。这属于「测试证明了它证明不了的东西」。
置信度：证据确（两侧文本都在）；**漂移是否已发生未核**（proactive-observer.mjs 全文未读）。

**低-1｜同票重放防护是注释断言，不是本文件的机制**
证据：proactive.mjs `event` 构造注释原文
`// 内部承载用事件…id 与任务同票——loop 的会话内幂等（同 event.id 的 user 行在账 = 跳过）因此顺带挡住同票重启重放的双轮。`
问题：proactive.mjs 自己**没有票号账**，也不查 `originRefs` 是否消费过；防重放 100% 依赖 `agent-loop.handleEvent` 的会话内幂等实现。该实现未读 → 这条防护是「借来的」，借出方改一处，主动回话就双发。

**低-2｜意图创建不校验有效期方向与 decision/notBefore 形状**
证据：`expiresAt: Number(d.expiresAt) || now() + 48 * 3600_000` 与 `transition(id, to, { decision, notBefore })` 直接透传 `...(decision !== undefined ? { decision } : {})`。
后果：可建「出生即过期」的意图（只等下一轮 `expireDue` 收尸，其间 `create()` 的 live 判定 `(Number(cur.expiresAt)||0) > now()` 为假 → 去重放行，可被刷出多条）；`decision` 无值域校验，审计读到的裁定可能是任意串。

**低-3｜事件账无裁旧 + 构造即全量 parse 并写盘**
证据：`loadEvents()` 用 `readFileSync(eventsFile,'utf8').split('\n')` 全量；`createIntentStore` 构造末尾 `rebuild()`，`rebuild()` 内 `snapshot()` → `atomicWriteJson(stateFile, ...)`。
后果：`intents.jsonl` 无上限，意图攒到几万条后每次进程启动都是全量 JSON.parse + 全量快照重写；对本轮「只读观察者」无影响，但它是写者，会与并发读者抢文件。另外 `seq` 恢复用 `String(ev.intent.id).split('_')[2]` —— id 形如 `pi_<base36>_<n>`，base36 不含下划线故安全，手改残缺 id 会得 NaN 被跳过、不崩，这点是好的。

**低-4｜`dedupeKey` 押在 `evidenceRefs[0]` 上**
证据：`dedupeKeyOf` = `[source, reasonCode, target?.scene ?? '', reason?.evidenceRefs?.[0] ?? ''].join('|')`；`validateDraft` 只查 `evidenceRefs` 是非空数组。
后果：首证据不稳定（例如塞时间戳/纳秒 id）→ 去重键失效 → 同一件事反复建意图反复打扰。设计书 §3.4 的「不只靠时间窗」意图被证据选材质量架空，而选材在 observer（未读）。

### 值得一提的「读对了」的部分（避免报告只列问题）

- 意图账状态机本体是硬的：`STATUS_TRANSITIONS` 显式表 + `assertTransition` 抛错 + `transition()` 先 `assertTransition` 再落账（非终态不复活、终态 `[]` 全封）。
- 坏行不静默：`loadEvents` catch 里 `log('intent 事件账坏行隔离（不静默）：…坏行跳过，好行照读（D-3 同族）')` —— 符合本仓「账不撒谎」的口径。
- 快照失败降级真话：`intent 快照写不进（…）——事件账仍在，重启可重建。` 事件账是唯一真相、state.json 只是可重建快照，这个层级关系写对了。
- `proactive.mjs` 没有第二条循环：`loop.handleEvent` 单一实现、失败形状原样改写为「不假装说过话」、`onReply` 抛错时明说「回话本体已落账，去向真话在此」。这几处与账本里「决定权归本体、注入不等于决定」的架构承诺是一致的。

### 未决事项（下一轮第一件事，按优先级）

1. **`shell/body-host.mjs`（38362 B，未读）**——身体数据写入面的唯一壳侧写者。必查：`normalizeMoodEvent` 是否已有 levelGate（历史 R10B-01 位置 :92-103）、`mealTierKey` 兜底键（:341 与 R10B-02）、`civDay` 时区与核 `dayKeyFromMs` 的分歧（:326-341 vs R10B-03）。**这是「身体数据写入」命题的主体，我没读，等于没审。**
2. **`dsh-body/index.js`（40680 B，未读）+ `lib/`**——注入面（两段：此刻 / 刚刚）。必查历史 R1C-22 是否修掉：外部直写 `body-events.jsonl` 的超长行、`renderFastSection` 出口不滤数字（对照 `renderBody` 有 stripDigits）。这条是「注入面隔离」的核心既有缺口。
3. **`shell/urge-hook.mjs`（9435 B，未读）**——`urge 灯单写者纪律` 只能在它 + `dsh-body` 里判。现在我只能说：`proactive.mjs` 侧是**纯消费者**（只取 `originRefs[0]`/`token` 不写灯），这一点干净；写侧未看。
4. **`shell/proactive-decision.mjs`（6163 B）+ `proactive-audit.mjs`（3577 B，未读）**——「十硬规则绕过面」的全部门都在 decision 里，我一个字没看。**这一命题本轮零覆盖。**
5. **`shell/proactive-observer.mjs`（9675 B，未读）**——「观察器三新源只读性」零覆盖；只从 grep 得知它构造参数里无 `urgeStatePath`、`urgency` 恒 `'low'`（:101、:160 两处候选构造点），以及 :43 的 resolveScene 复制（见中-3）。
6. 中-1 的影响面需要一次调用方排查：谁有权限把 `kind:'proactive'` 任务投进 `createProactive().run()`，以及 `payload.from` 在链路上是否被外部输入污染。

**一句话给汇总的人**：意图账这一块我读完了，状态机主体可信，但「created 绕过」和「from 可伪而 origin 恒定」两处是实打实的，别按「已审无碍」记账；其余三个命题本轮**没有结论**，不能拿这份报告当它们过关。
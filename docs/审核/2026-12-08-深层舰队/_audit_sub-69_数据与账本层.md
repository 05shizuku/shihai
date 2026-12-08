## 结论

**先说清这份报告能证明什么**：这次只读审核只完成了一部分——`core/memory.js` 读到了约 24,000/58,996 字（到 `renderSelfSection` 前，约 40%），`dsh-remember` 侧（`commands/remember.mjs`、`write.mjs`、`book.js`、`index.js`）**零行阅读**。因此：

- **makeNode 字段成形 / 四问字段 / 染色层 / private / 封存三态的读侧判定：已核实**（证据如下）
- **verificationStatus 透传链：上游（makeNode 白名单）已核实，下游消费（`activation.js:verificationStatusOf`/`verificationMultiplierOf` 实现）未读**
- **写入原子性：完全未审**——`memory.js` 文件头自证「纯函数，不碰文件」，原子性不在本文件，我未读到承担它的 `book.js`/`saveNodes`
- **投影/折叠对四问数据的影响：完全未审**

所以下面前三条是**已核实的发现**，后面是**结构判断与未决缺口**，不要混读。

### 发现清单（按级）

| # | 级别 | 发现 | 证据位置 |
|---|---|---|---|
| 1 | **高** | makeNode 是「白名单对象字面量 + 少数字段条件上键」，加载链 `loadBook→normNode→makeNode` 会**静默洗掉任何未列入的字段**，而 saveNodes 裸写会把洗过的结果落盘——字段丢失不可逆。代码注释自己承认已踩过两次（origin、verificationStatus 四件） | memory.js:445、:450、:454-461、:474 |
| 2 | **中** | verificationStatus 四字段**不是整体透传**：三个留痕字段（ChangedAt/Reason/Evidence）只在 status 落在三枚举内时才被搬。status 缺失或写脏（如 `""`、`"Verified"`、`"suspect"`）→ reason/evidence 静默丢弃，与 status 同批消失 | memory.js:454-461 |
| 3 | **中** | 布尔字段一律 `Boolean(src.x)`：盘上若为字符串 `"false"`，会变成 `true`——`sealed:"false"` 反向把条按住（退出全部注入）、`private:"false"` 反向把条藏进深观。脏数据只会往「更封闭」方向放大，不会失败打开 | memory.js:424（`sealed: Boolean(src.sealed),`）、:412-414 注释下的 `private: Boolean(src.private),` |
| 4 | **中** | `sealCond` 封存是 **fail-open**：依赖条「被顶掉/不在了，就自己松开」，而 `dir = byId || indexNodes(nodes)` 在调用方传入**过滤后子集**时，目标条不在集合里 → 封存被误判为已松，条重新参战 | memory.js:184-188（`const dir = byId || indexNodes(nodes)`）、:429 三态注释 |
| 5 | **中** | 注释与实现存在张力：:429 声称「sealed 跟这两种并列，**restore 一次全清**」，但 `setSealed` 只写 `sealed` 与 `lastAt`，**不碰 sealUntil/sealCond**。若 restore 走的是 setSealed，则「一次全清」是注释超吹——清掉 sealed 后 sealUntil 仍在未来，条仍被按住 | memory.js:1484-1486（`return { ...node, sealed: Boolean(sealed), lastAt: now }`）vs :429 |
| 6 | **低** | 字段随 kind 迁移静默丢失：`hits` 只对 habit/curiosity 保留、`context` 只对 habit/curiosity/skill/person 保留；一条 habit 改成 fact 再改回 → 计数从 0 重来，「第 2 次＝习惯成立」门槛被重置 | memory.js:274 起的字段段（`hits:`/`context:` 条件三元），行号未精确定位 |
| 7 | **低** | id 冲突静默丢弃：`normNodes` 用 `seen` 去重，后写的那条直接 `continue`，无告警；id 来自 `cleanText(src.id,40) || makeId(...)`，脏 id 被规范化后可能撞上另一条 | memory.js:474 及其后的 `seen.has(n.id)` 去重段 |
| 8 | **低** | `unverified` 隔离是双闸（候选过滤 + 系数），但两处都有 `includeUnverified` 逃生开关；封存同理有 `includeSealed`。默认值都是 false，**但调用点默认值未核**，任一处显式传 true 即隔离失效 | memory.js:184-189、:1436-1447 |

### 已核实做对的地方（不算发现，但审核要给对账）

- **封存自松不改账本**：`isSealed` 返回副本上 `next.sealed = false`，账本节点本体不动 —— 与文件头不变量「账本本身不被时间改，重放同一天永远得同一个结果」（memory.js:1-5）一致，:166-169 注释也重申。这是正确设计，不是 bug。
- **四问门是全账本一个口径**：`hasThought` = changes/conflicts/willDo/known 任一非空，`activeSelfNodes`(:560)、`unsettledNodes`(:672) 都走它；`willDo` 兼容 `will_do` 旧键。四问字段本身在 `renderLine` 里**不参与渲染**（仅 curiosity 分支用 `hasThought` 打「还没想清楚」:520 附近），所以投影文本不会泄露四问原文——但这也意味着「投影/折叠对四问的影响」这一问的答案**取决于我未读的注入段构造**，不能据此结论。
- **脏数据兜底方向正确**：`makeNode` 开头 `src` 非对象兜 `{}`、空 text 返 null、person 缺 context 返 null（:280-281），单条坏行不会让整本账读不进来。

### 未审 / 未决（必须交代的缺口）

1. **写入原子性：未审（本次任务的四分之一没做）**。`memory.js:1-2` 明确「纯函数，不碰文件、不看时钟」，原子性归属于 dsh-remember 的落盘层。建议下一步读：`dsh-remember/lib/book.js`（`saveNodes`/`loadBook`，docs 里引到 book.js:279-296 整写 memory.json）、`dsh-remember/lib/*` 下的 tmp+rename 实现。**在读到之前，我不能对「写入原子性」给任何评级。**
2. **verificationStatus 透传链下游未读**：`activation.js` 的 `verificationStatusOf`（undefined→? ）与 `verificationMultiplierOf`（unchecked 是否 ×0.7、unverified 系数）未读。发现 #2 的「status 脏则留痕全丢」是否造成实质错判，取决于 `verificationStatusOf` 的兜底。
3. **投影/折叠未读**：`dsh-remember/index.js`（134KB）、`ui.html`、`client.js` 未读，四问数据在注入段/折叠视图里是否被重排、截断、跨层泄漏，无法回答。
4. **restore 实现位置未定位**：发现 #5 的定性取决于 restore 是否在 setSealed 之外另行清 sealUntil/sealCond（可能在 memory.js 24,000 字之后）。
5. **行号精度**：发现 #6、#7 涉及的具体行号我没精确定位（只在字符偏移段内读过），复现方式是按字段名 grep（`hits:`、`context:`、`seen.has`）。凡上表给了 `:行号` 的，均来自 grep 命中的精确行；未给行号的不要当行号用。

### 一句话风险

**最该修的是 #1（结构性的）**：账本「字段集由 makeNode 字面量定义」这一事实，使任何新增字段都必须同步改 core，否则经过一次重启+落盘就永久蒸发——这和它自己记录在案的两起前科（origin、verification 四件）是同一个病，只修个案不修模式，第三起只是时间问题。

*审核人：识海子智能体（工人）。方法：fileInfo 量尺 → grep 定位 → readFile 分页（0/12000 字符偏移）。零文件改动，未使用写/执行类工具。*
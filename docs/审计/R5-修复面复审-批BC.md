# R5 修复面复审 · 批 P②-B + P②-C（写侧剥标签 + origin 写时归属，挡下契约化与收口，commits 6780e3e + c8a5719）

> 2026-11-30 落稿。复审对象：`6780e3e`（批 P②-B：9 文件 +858/−7——core/memory.js makeNode 条件上键、
> commands/remember.mjs 剥标签接线 + origin 打标、commands/ledger.mjs originOfTurn、ADR-0011 新建、
> adr 索引行、test/p02-b.test.mjs 12 钉 + privacy.test 延伸 1 + book.test 透传钉 1、批 A 报告随批入库）+
> `c8a5719`（批 P②-C：8 文件 +480/−19——ADR-0011 挡下枚举节、test/p02-c.test.mjs 5 钉、
> dsh-remember/README.md 权限门节 + 隔离节勘正、index.js 隔离注释勘正 5 处、smoke.mjs、v0.30.0、总账追记）。
> 量尺：docs/权限门-P02-施工稿.md §0 契约 6-9 + §2.2/§2.3；先例：docs/审计/R5-修复面复审-批A.md
> （R5A-001 strip 残留警示是批 B 接线的验收项）；契约本体：dsh-remember/docs/adr/0011-权限门三件套.md。
> 方法：两 diff 逐行审 + 盘上现文逐处核 + 判官全跑（只读行为，账本全走临时目录）+ 机制链核验
> （makeNode 字段集跨 commit 对照 1f2789f↔现文、saveNodes/loadBook 归一化链、origin 读侧消费面 grep 全景）。
> git 通道：GitHub Desktop 内置 git（仓内一律相对路径，行号以盘上现文为准）。

---

## 一、执行摘要

**计数**：P0×0 · P1×0 · **P2×2**（R5B-001/002）· **P3×3**（R5B-003/004/005），共 5 条，全部**确证**（无待核）。
**三分类**：修对 6 块全净（重点 1/2/4/5/7/8）+ 2 块主体修对但带修出问题（重点 3 码面修对/其 ADR 记档面
修出问题 R5B-002；重点 6 口径勘正修对/其随批文档面修出问题 R5B-001/003/004/005）· 待核 0。
两条 P2 均为**文档层损伤**（README 段表整行丢失、ADR-0011 记档与已落地裁定相反），零运行时影响；
三条 P3 为注释级勘正遗漏/损坏与索引行脱节。**代码面两批全部修对，未发现任何行为病。**

**判官记录（复审实跑）**：

| 判官 | 结果 |
|---|---|
| node --test dsh-remember/test/ | **335/335 全绿**（批 B 基线 330 + 批 C 新钉 5，与两 commit 判官一致） |
| dsh-remember/tools/smoke.mjs | **412 项通过**（零漂移） |
| tools/share-check.mjs | 七查全过，exit 0（p02-b/p02-c 新夹具全过 ① 号码候选查） |
| 考卷 run.mjs --gate | exit 0 双门 PASS（个别正题门内波动——本轮「她说相信我」一题未进前五，R4/R5A 判官先例口径；包裹/origin 不进考卷输入，run.mjs 直读裸账） |
| node --test service/test/ | 9/9（双模式回归） |
| node --test dsh-qq-bridge/test/ | 121/121（桥零触碰回归，批 B/C diff 均不含 dsh-qq-bridge/） |

---

## 二、重点清单逐项结论

### 1. 剥标签接线（契约 6）—— 修对

- **总闸口先剥后截**（remember.mjs:104-106）：`text = cleanText(stripUntrusted(rawText), clamp(c.maxTextLength, 40, 8000))`
  ——剥在 cleanText 的第一参数完成、截断在 cleanText 内部 slice（core/memory.js:230），**截断发生在剥后**，
  标签整句不可能因截断被劈开漏剥；计数 countWrapNotes（:62-67）与 stripUntrusted 同一把「整句逐字」尺
  （同为 split 整句计次/整句剥除），口径一致。
- **全覆盖**：grep remember.mjs 的 appendJsonLine 共 5 处——主路 :466、curiosity 重复路 :150、habit :206、
  skill :274 全部吃闸口产出的 `text` 变量（行内 `text: text || cu.text` 为剥后文本）；第 5 处 restore :340
  不吃新 text（用 `res.restored.text`，留痕不打标，契约射程外）✓。主路 makeNode、三条重复路、四条原话层
  行**同一个变量单点剥**，无第二写入口。
- **剥动出声双通道不记原文**：log :110 固定文案 + 计数（`写侧剥标签：剥掉 N 处包裹标签（…不记原文）`）；
  回执 stripNote :107-109 固定文案——两通道均为无原文子串的常量文案；p02-b 钉（test/p02-b.test.mjs:226-246）
  正反双向断言（含「log/notes 里没有正文片段」负断言）。既有「记下」log 带正文的旧形状（:520-522）是改动
  前就有的行为，且记的是**剥后**正文——钉的注记已声明不在射程，成立。
- **R5A-001 剥后残留被收掉（钉在案）**：cleanText = `\s+`→`' '` + trim（core/memory.js:229-231）——段形状
  尾 `\n`、桥形状尾空格在剥后必被归一；p02-b 钉（test/p02-b.test.mjs:249-262）对节点与原话层行双面断言
  「无尾空白」+ 等值断言「剥后即正文」。批 A 警示按修法原文执行（剥动检测后做既有 cleanText 归一 + 落钉）✓。
- **无剥动回执逐字不变**：stripNote 空串时三条重复路三元式原样回落、主路 notes 数组 :524 仅在有剥动时
  push；无标签输入 `text === cleanText(raw)`（钉 :264-296 四例 + 5000 字截断尺同 1200）——契约 6 的
  「入库协议」只改变带标签输入，零漂移面成立 ✓。
- **纯包裹句**：剥完即空 → 既有空拒（:111 回执逐字不变），log 在空拒 return **之前**已出声（:110）——
  与 ADR-0011 记的形状逐字一致，钉 :264 组末尾断言（ok=false + 空拒文案 + log 恰一次）✓。

### 2. originOfTurn 单实现（契约 7）—— 修对

- **同窗同源零第二份扫描**：originOfTurn（ledger.mjs:101-108）判定本体 = 直接调用 currentAudience(:75-87)
  ——同一本 book.intentIndex、同一个 AUDIENCE_WINDOW_MS 10 分钟窗（:72）、同一条扫描，这里只做三档映射；
  grep remember.mjs 的 intentIndex 仅 :324（按 id 找事件，非窗口扫描）；remember 全程同一个 `t = now()`
  （:97）喂 makeNode 与 originOfTurn——同拍同窗同值 ✓。
- **三档映射 + third 永不产出**：solo→self / private→companion / `startsWith('group')`→group（:104-106）；
  currentAudience 只产 solo/private/group: 三值（:80-86），fallback self 是死代码保险；函数体无 third 分支
  ——钉（p02-b:299-332）断言三档产出全 ∈ {self,companion,group} 且 ≠third ✓。
- **打标覆盖**：主路 :394-399（node.origin 在 makeNode 之后、replaceNode/saveNodes :515-519 之前赋值——
  memory.json 落盘带 origin）；三条重复路 :148/:204/:272（节点活行按本次落账窗口打标）+ 四条原话层行
  :157/:213/:280/:483（append-only，各轮各自的 origin 留在各自行上，历史行不回改——钉 :354-371 两行
  self/companion 共存断言）✓；restore 留痕行 :340-351 无 origin ✓；forget 留痕行（write.mjs 零改动）
  无 origin（钉 :374-410 断言）✓；vikarma 不在 remember.mjs、批 B diff 零触碰 ✓。
- **origin 不参与 audienceVisible 的钉真断言了**：p02-b 钉（:453-490）四场景——同受众不同 origin 过滤结果
  逐字同、origin=group 不豁免受众过滤、origin=group+audience any 照常可见、memory_list 同组列/异组隐；
  privacy.test 延伸钉（:253-283）e2e 面注入段零 origin 字样断言。读侧零消费另有结构性实证：全仓 grep
  `origin` 字段消费点仅 makeNode 白名单透传与命令层赋值（recall.mjs 的 origins/originSuffix 是缘起链
  机读投影旧概念，同名字不同物）✓。

### 3. makeNode 条件上键（lead 裁定落地）—— 码面修对（其 ADR 记档面修出问题 → R5B-002）

- **重构零损（对照 1f2789f）**：makeNode 字段集 36↔36 逐字段对照**零差**（id…supersededAt 全同序同默认）——
  diff 仅两 hunk：`return {` → `const node = {` 与字面量收尾后追加注释 + 条件挂 + `return node`；
  origin **不在字面量里**（条件挂），未打标条目的 JSON 形状与旧版逐字节同构 ✓。
- **白名单内才上键**（core/memory.js:430）：`['self','companion','group','third'].includes(src.origin)`——
  白名单外（'hacker'）不透传（book.test:311 钉 n4）；旧行/未打标条目（narrate :178 / transform :256 的
  makeNode 入参不带 origin，write.mjs 零改动）保持无字段 = 缺省 self（book.test n3 + p02-b 钉 :413-440
  旧行逐字节不动 + 只增前缀断言）✓。third 在白名单内 = 盘上手改 third 的行重启后保留——与「永不回改」
  一致（生产端永不产出、加载端不洗）✓。
- **加载路径保真链（机制核验）**：loadBook→normNodes（book.js:205）→normNode→makeNode（memory.js:443）
  透传保 origin；saveNodes（book.js:286）**裸写** book.nodes 不归一——洗字段只可能发生在 load 归一化一环，
  裁定正好补在那环；重启 + 再存 origin 存续（book.test:311 钉 n2 + 本链核验）✓。
- **修出问题（文档侧）**：ADR-0011:26 仍断言「core 不感知…重启加载会吸收掉 origin…下一次 saveNodes 会洗掉
  ……留裁定」——与本 commit 已落地的透传直接相反（详见 R5B-002）。

### 4. 挡下契约钉质量（p02-c.test.mjs 5 test）—— 修对

- **八段全空断言强度**：被挡会话 ownSections.length===0（harness section() 收集器计数 = **真测到零段
  注册**）+ 范围内对照面 deepEqual 八段名与注册序（test/p02-c.test.mjs:50-59 SECTION_NAMES，:165-168）
  + 主池段有货断言（:169-170）——「空」是真被挡而非插件没挂段，双面钉死 ✓。
- **REJECTS 覆盖面**：表内六工具（memory_list/emotion_state/emotion_tune/vikarma/narrate/transform，
  index.js:806-822）逐类 deepEqual + 兜底三工具（remember/recall/forget 走 index.js:827 兜底形状）deepEqual
  = **九工具全覆盖**；「REJECTS 形状表六工具 + 兜底三工具」的说法与码逐字核对**正确** ✓；缺必填会坏结果的
  形状合规诉求（index.js:802-804 注释）被 deepEqual 实钉 ✓；让位钉（:278-311）另证 note 覆盖后形状仍合规
  （index.js:832 spread 语义）+ 与范围外话不混用 ✓。
- **attachOk 正则断言做法可靠**（钉④ :315-350）：正则要求函数体恰为「enabled 闸 + return scopeOk(agent)」
  两步（index.js:1998-2001 实文匹配，\s* 容空白）——体内任何增行/改写都使 match 失败 = **误红方向安全**
  （fail loud）；第二判定路径进函数体必破坏正则 = **漏红不可能**；体外的第二判定由调用点逐字锚封住
  （inline :2200 `if (attachOk(agent)) attachSection(agent)`、:2194 `if (!scopeOk(agent)) {`、service :1256）
  + 单判定声明注释在位（:1988）。剩余盲区只有「新增第三调用点不经 attachOk」——枚举 + 评审管，可接受。
- **service 同钉真跑**（钉⑤⑥ :354-401）：真 startServer（port 0 随机口）、范围内 HTTP 写账成功
  （got.ok===true 证明服务在役、HTTP 面真通）→ 范围外九工具同文案（注册壳单实现的结构性保证被实测）→
  claimInstance 接管后 /health 带正确 token 仍 503 + error 逐字 ✓。mode:'service' 外壳不是摆设。

### 5. ADR-0011 挡下枚举 —— 修对（行号锚逐一核对）

- **四类锚点全部与 v0.30.0 工作树一致**（约 20 处逐一核对）：① :805 OUT_OF_SCOPE_NOTE / :806-822 REJECTS /
  :827 兜底 / :831-833 让位回执 / :834-838 execute 查闸 / :835-837 拒绝日志 / scopeOk inline :1988-1996 /
  service 同判据 :912-919 / inline 挂段闸 :2194-2204 / service :1249、:1256 / sweepAgents :2079-2089；
  ② restrict :2032-2041 / guard :2042-2057 / 固定话 :2049 / denied :1980-1986；③ claimInstance :1430-1442 /
  锁公告牌注释 :1430-1432 / 叫醒 :1852 / 情绪心跳 :1950；④ server.mjs:447-454（503 固定话 :453、让位 log
  只出一遍 :449-452）/ 停机锁易主不动 :664-669。**零漂移**（施工稿旧行号按批 A 备注2 的约定由本节接管，成立）。
- **「受众 hard 滤空与深观过滤不是挡下」边界表述与 recall.mjs:289-308 现实一致**：截短 :290／省略 :291／
  受众 hard=「没翻」soft=「排到了后面」:292-298／深观 N 条 :299-302／包裹句 note 前部 :303-308——全在
  正常过滤面（不拒、无固定话、只在 note 说清），与枚举的「资格闸 vs 可见性」两分法吻合 ✓。

### 6. README 隔离节勘正 —— 口径修对（restrict 注记与钉②不矛盾）；随批文档面修出问题（R5B-001/003/004/005）

- **新口径与码一致**：九工具 = TOOL_NAMES 九名（index.js:176）；八段全不挂（README:616，与 p02-c 钉①
  SECTION_NAMES 同族）；deny 九名（钉② deepEqual NINE，test/p02-c.test.mjs:249-253）✓。
- **「真机事实 2026-11-01」注记在九工具时代仍成立，且与钉②不矛盾——分层判**：钉②断言的是**代码行为**
  （isolateAgent 挂出的 restrict deny 清单 = 九名，harness 记录入参）；注记说的是**宿主效果**（真机上
  restrict 只认全局注册名，对插件 scope 注册的九名报 unknown、挡不住，可靠层是 guard）。两者不同层：
  前者钉「挂对了名单」，后者记「这层在真机无效、guard 才实拦」——ADR-0011 ② 的「restrict——真机对插件
  scope 注册名无效，常态留痕」正是两层的接点。九工具时代注记仍成立（guard 匹配 TOOL_NAMES 九名，
  index.js:2046-2050）✓。**注记对，钉也对，无矛盾。**
- **修出问题**：README:424 段表 habit 行被隔离节列表项整行顶掉（R5B-001）；勘正漏网 index.js:2016
  「我们这四个」（R5B-004）；smoke.mjs:93「这七个名字」未勘正且同句被改坏（R5B-003）；adr 索引行状态
  未随批 C 同步（R5B-005）。

### 7. v0.30.0 bump —— 修对

- 版本链一致：dsh-remember/package.json 0.30.0 / 根 README 徽章 v0.30.0 / index.js:177 VERSION 动态读
  PKG.version / dsh-remember README 权限门节标题 v0.30.0 / 总账追记 v0.29.0→v0.30.0 ✓；全仓无 live
  0.29.0 残留（grep 仅命中审计报告、总账、G2 施工稿的历史记载行——只增不改文档的合法引用）✓。

### 8. 隐私 —— 修对

- 新文案与夹具零真昵称、零聊天原文；占位口径统一（好友甲式占位 + 五位系统号形状占位号——在 share-check
  ① 的 ≥6 位判据之下且属系统号形状，exit 0 实跑确认；本报告按报告纪律以形状转述、不引原文）；群 fixture
  用 g-001/g-002 形状；session id 全占位（s-p02b/session-in/session-out/ghost）；p02-b 夹具 cwd 用施工机
  工作目录形状的无用户名绝对路径（见备注 5，无隐私成分）。

---

## 三、发现清单（R5B-nn）

### R5B-001 | P2 | dsh-remember/README.md:424
**问题**：批 P②-C 的 README 编辑把「每次开头挂什么」段表中的 `dsh-remember:habit` 表行整行替换成了
隔离节的列表项「1. 八段全不挂（…；R5 批 P②-C 钉①）；」——该列表项落错位置（正确落点在同文件 :616，
且 :616 已有一份），段表 habit 行**信息丢失**，表格被一条有序列表行打断（GFM 渲染中 ：424 终止表格，
其后 ：425-427 的 narration/stream/主池行失去表头退化为残表）。
**证据**：盘上现文 :422-427 表行序列 self/curiosity/**列表项**/narration/stream/main；`git show c8a5719^`
中该行原文为「| `dsh-remember:habit` | 【习惯】走快通路的那些 | order 8680，≤320 字 |」；现文 grep
`dsh-remember:habit` 仅剩 :139（段落清单处），表行确认消失。
**触发与后果**：随仓公开文档——读者按段表看「开头挂什么」缺习惯段一行、表格渲染断裂；「八段全不挂」
句在 :424/:616 重复出现两份，后一份才是对的。
**修法**：把 :424 恢复为 habit 表行原文（上引 c8a5719^ 可整行取回）；「1. 八段全不挂…」仅保留 :616 一份。
**置信度**：确证。

### R5B-002 | P2 | dsh-remember/docs/adr/0011-权限门三件套.md:26
**问题**：ADR-0011 §3 末条「已知边界（如实记档，待 lead 裁定）」仍断言「core/makeNode 是固定形状对象
字面量，**重启加载（loadBook→normNodes→makeNode）会吸收掉节点上的 origin 字段**；下一次 saveNodes 会把
该字段从节点表里洗掉……需要 core/makeNode 一行放行（src.origin 透传）——按批 P②-B 纪律不先斩后奏，
**留裁定**」。但 6780e3e 同 commit 已把裁定落进 core/memory.js:430（白名单条件上键），提交信息与
memory.js:427-428 注释（「R5 钉（批 P②-B 裁定）……重启+saveNodes 不再洗掉来源归属」）、book.test:311
新钉、加载保真链（normNode→makeNode 透传 + saveNodes 裸写，本报告 §二.3 机制核验）四方一致宣告裁定
已落地——**ADR 正文成了唯一还在描述旧状态的地方，且断言与码相反**。c8a5719 更新 ADR 时只改了状态行
与追加挡下枚举节，没改这条。
**证据**：ADR-0011:26 全文（引文见上）；core/memory.js:430；dsh-remember/test/book.test.mjs:311-321；
6780e3e 提交信息「origin 持久化裁定（lead）：makeNode 返回对象改条件上键……加载路径 normNode→makeNode
经此保真」。
**触发与后果**：契约本体自相矛盾——按 ADR 读会得出「节点级 origin 不跨重启持久、持久层只有 lines.jsonl」
的错误结论（实际节点级已持久，这正是裁定要买的东西）；「待 lead 裁定」话头开着，后续批次可能把它当
未决事项重提或重复动刀；ADR 是本批立的契约文档，其权威性被自己损伤。
**修法**：§3 末条改写为裁定已落：「已知边界 → 已裁定（2026-11-30）：makeNode 白名单条件上键
（self/companion/group/third 内才上键，core/memory.js:430），加载 normNode→makeNode 保真——节点级 origin
跨重启持久；持久层双轨（lines.jsonl 行级 + memory.json 节点级），旧行/未打标条目仍无字段 = 缺省 self
（book.test:311 钉）」。
**置信度**：确证。

### R5B-003 | P3 | dsh-remember/tools/smoke.mjs:93（同病灶 :880）
**问题**：两处注释的「所以」被改坏成「以以」——c8a5719 对 smoke.mjs 的仅有的两个 hunk 全是这处损坏；
且提交信息声称的「smoke 注释 1 处」九工具勘正**实际没有发生**——:93 仍写「把这七个名字一律拒」（九工具
时代旧口径）。两处均为注释，零行为影响。
**证据**：盘上现文 :93「// unknown global tools），以以 agent 自己那层还得挂一条 guard 把这七个名字一律拒。」、
:880「// 也就是此刻受众=private。以以 solo 打标这条要等窗过了才准 ——」；c8a5719 diff 两 hunk 均为
「所以→以以」替换；smoke 判官 412 通过（注释不参与断言）。
**触发与后果**：注释语义破损（「以以」不成词）；:93 的「七个」与 index.js:176 TOOL_NAMES 九名、
README:617-619 九名口径不一致，误导后来者；提交信息的勘正记账与 diff 实况不符（记账失真）。
**修法**：:93 改回「所以 agent 自己那层还得挂一条 guard 把这九个名字一律拒」（顺带完成声称过的勘正）；
:880「以以 solo」→「所以 solo」。
**置信度**：确证。

### R5B-004 | P3 | dsh-remember/index.js:2016
**问题**：隔离三层注释勘正（同注释块 :2014/:2016/:2017 已改「九个」）漏了同块内一句「我们这四个是插件
scope 里注册的（所以 agent 看得见）」——「四个」为九工具时代前旧口径，与同函数相邻已改的「九个」自相
矛盾（同族注记 README:623 已改「我们这九个」）。
**证据**：盘上现文 index.js:2014（九个）/ :2016（四个）/ :2017（九个）三行并列；c8a5719 对 index.js 的
5 处勘正不含此行。
**触发与后果**：注释级——读者在同一段里读到「九个/四个/九个」并存，误以为有两个工具集。
**修法**：「我们这四个」→「我们这九个」。
**置信度**：确证。

### R5B-005 | P3 | dsh-remember/docs/adr/README.md:21
**问题**：ADR 索引行 0011 的状态列仍写「已采纳（2026-11-30；批 C 待施工）」——与 ADR-0011 状态行
（c8a5719 已改为「三批全部落地——P0② 三件套齐」）脱节；批 C 更新 ADR 正文时漏了索引行。
**证据**：盘上现文 adr/README.md:21；0011-权限门三件套.md:3。
**触发与后果**：索引页指向「待施工」，读者按索引会跳过已收口的三件套——与 R5B-002 同族的「批 C 收口
文档同步不彻底」。
**修法**：状态列改「已采纳（2026-11-30；三批齐，v0.30.0）」。
**置信度**：确证。

---

## 四、备注（不立案事项）

1. **契约 6 射程 = 入参 text**：args.context/where/tags 不在剥标签射程（施工稿 §1.3/§2.1 原文只授权
   「入库前剥掉包裹标签」落点在写路径 text；批 B 的 ADR 记因也只记 text）。带标签的 context 字段会不经
   剥除入账——现状无触发面（递话正文走 text），与 narrate/transform 的复核条件同族（实测案例出现一次
   即重开），建议批后随手在 ADR-0011 §2 记一句射程边界即可。
2. **scopeOk 孪生无比对钉**：inline :1989-1996 与 service 分支 :912-919 是 R4 时代既有孪生（ADR-0011 以
   「service 同判据 :912-919」记档承认），本批未动刀、无逐字比对钉—— twin 漂移目前靠评审管；后续动
   scopeOk 记得两处同改（R1D-05 twin 家族先例口径）。
3. **p02-c 钉④正则的形状脆弱性**：重排版（加分号、注释行、断行变化）会误红——方向安全（fail loud）；
   勿为过钉而放宽断言，改函数体时同步改正则是预期动作。
4. **smoke.mjs:223/:234 的「账本四个」「七个段」**是旧 rig 形状断言（4 工具注册面 / emotionSection 关档
   下 7 段），不是九工具勘正射程内的口径残留——不动。
5. **p02-b 夹具 cwd 用「D:\work\测试」**（施工机会话工作目录形状）：无用户名成分、仅作 scope 前缀串用、
   任何机器可跑——无隐私问题；换 tmp 拼接更净，不立案。
6. **考卷门「她说相信我」一题本轮未进前五**：门整体 exit 0（R4/R5A「Amikar 在写」先例口径的门内波动）；
   包裹/origin 不进考卷输入（run.mjs 直读裸账），非本批引入面。
7. **批 A 报告随 6780e3e 入库**（docs/审计/R5-修复面复审-批A.md）：内容与本报告所引一致（R5A-001 警示
   已按其修法执行），无出入。

---

## 五、隐私与分享自检

本报告无 QQ 形号码原文（涉案占位号一律以「五位系统号形状占位号」转述）、无真昵称、无聊天原文（夹具
文案为合成句，仅按需短引）、无令牌、无含用户名的绝对路径（D:\work\测试 无用户名成分；git 通道以
「GitHub Desktop 内置 git」表述，仓内一律相对路径）；GitHub 账号 ID/维护者邮箱未引用（公开身份口径可引
——本报告延续批 A 先例不引）。复审过程文件（两 diff 快照）全部落在本仓之外的临时目录，未进仓库。

---

*复审人：Amikar（executor，只审不修——除本报告外仓库零文件改动，未 commit/push）。
判官全跑记录见 §一；机制链核验（makeNode 字段集跨 commit 对照、saveNodes/loadBook 归一化链、
origin 读侧消费面 grep）为本复审自有实验，真账只读。*

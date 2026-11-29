# R1 审查报告 · 分工 D「命令与面」（dsh-remember 命令族 / client / tools / UI / dsh-she）

- 审查轮：R1（只审不修，纯静态；未跑 git、未跑测试与冒烟）
- 日期：2026-11-29
- 量尺：《Amikar 完整功能与实现说明书》v0.2 §三/§四/§九/§十二 + `docs/审核清单-对照说明书.md` 十二查
- 基线版本：v0.27.3

## 一、范围与读法

**逐行读过的源码**（行数以实际文件为准）：

- `dsh-remember/commands/`：emotion.mjs（485）、ledger.mjs（406）、recall.mjs（323）、remember.mjs（521）、status.mjs（704）、write.mjs（308）
- `dsh-remember/client.js`（1852）
- `dsh-remember/tools/`：smoke.mjs（1597）、smoke-client.mjs（434）、dryrun-client.mjs（229）、preview.mjs（123）、eval-search.mjs（46）、exam/run.mjs（113）、exam/dynamic.mjs（132）
- UI 相关：`ui.html`（1147）、`locale/en.json`、`locale/zh.json`、`icon.svg`（资源件）、`cordis.patch.yml`、`package.json`
- `dsh-she/`：package.json、cordis.patch.yml、README.md
- 协议对账所需的前置阅读：`index.js`（2243，全文）、`core/protocol/io.js`（全文）、`core/fit.js`（全文）、`core/search.js`（全文）、`core/memory.js` 与 `core/intent.js` 的协议点抽查（makeNode/pushIntentIndex/audienceVisible/searchNodes）、`dsh-body/index.js` 的 sectionOrder 抽查、`lib/config.js`（全文）

**跳读（契约参照）**：test/*.mjs（其中 ui.test.mjs 已核对到星图新契约；activation/commands 两件按盲区需要抽查了 exists 覆盖）。

**技能目录**：本会话技能目录里没有与「仓库静态代码审查」匹配的技能（cordis-plugin-development 等面向当前 Harness profile 的插件操作，不是仓内源码审计），故未加载，按纯静态审查执行。

**已核对为「与描述相符」的已知遗留（不当新发现重复报）**：考卷隐私双卷（`tools/exam/frozen-public.jsonl` 46 题在仓，run.mjs `--public` 走 B′−0.05 双门账，与 ADR-0007 一致）；深观显形按钮与留痕旗联动已做（client.js `showPrivate`/ui.html `reveal`，私有旗在 stars 数据里、默认隐入背景）。

**本报告隐私自查**：不含 QQ 号/真名/生日/聊天原文/令牌/含 Windows 用户名的绝对路径；测试夹具里的号段一律不引用原文。

---

## 二、发现清单（按严重度排序）

### P0（无）

未发现数据损坏丢失 / 三不变量违反 / 安全隐私破口 / 在役挂。
正面结论（审计中专门查过、成立的）：写路径的内存回滚与 saveNodes 失败路径闭合（remember/write.mjs 批 C4 逐行保真）；原话层/回声/违熏全部 append-only，淡按住不删；recall/sections 的深观层过滤先于检索截断（recall.mjs:131-138，status.mjs hardAudNodes 双路滤 private）；受众三档判定单实现在 core/memory.js `audienceVisible`，写入按写时算（remember.mjs:334）；client.js/ui.html 的记忆正文全部经 React 子节点或 `esc()` 转义，无 dangerouslySetInnerHTML/innerHTML 直插正文；HTTP 面四路由全走 fail-closed 鉴权；tools 七件对真实账本零写入风险（smoke 全程临时目录 + DSH_HOME 重定向）；考卷门 exit code 真挂得住（run.mjs:94-104，`--gate` 设 `process.exitCode`，正/负题与 MRR 全口径）。

---

### P1

**R1D-01 | P1 | dsh-remember/commands/ledger.mjs:152**
问题：`scopedExists` 引用了未导入的 `isUnder`——本文件既无 import 也无定义（io.js 里有同名导出但只 import 了 `exists/readJsonLines`，见 ledger.mjs:45-48）。调用即抛 ReferenceError，被自己函数体的 try/catch 吞掉后**恒返回 false**。
证据：
```js
// ledger.mjs:152（scopedExists 内）
const inScope = roots.some((r) => isUnder(abs, r)) || (cwd ? isUnder(abs, cwd) : false)
```
全仓 grep：`isUnder` 在 ledger.mjs 仅此一处使用、零 import（`core/protocol/io.js:35` 与 `dsh-remember/lib/store.js:251` 都有导出，本文件均未引入；index.js 的旧闭包副本当年是 import 了 lib/store.js 版本的——搬运时漏带）。
触发条件与后果：命令层已接线在役（index.js:1368 建 ledgerCommands，:1646 memory_list、recall.mjs:115 经 `activationScorer→activationCtx→scopedExists` 同源调用，status 面板同路）。后果 = 契合路 `pathFit`（core/fit.js:167-181）的 `exists(t)` 永远 false：凡正文提到路径的条，path 小路从真实比值跌到 0，激活度四路里「契合」一路被系统性压低——**静默失灵、无任何报错**，正是「不干活但不报错」家族的现役病例。
建议修法：ledger.mjs 的 io.js import 列表补 `isUnder`（与 io.js 自家导出对齐）；补一条命令层特征测试：账本目录里真放一个文件、断言 `memoryList/recall` 路径上 `fitAxis` 的 path 轴非零（现测试只用假 exists 直接喂 fitAxis，见测试盲区 §四）。
置信度：确证（控制流逐行跟过：import 清单 → 全仓 grep → index.js 接线 → fit.js 消费点）。

**R1D-02 | P1 | dsh-remember/tools/smoke.mjs:227**
问题：冒烟断言「3 条路由」，实际 registerRoutes 挂了 **4** 条（/ui 上线后没同步）——冒烟现在必红。
证据：
```js
// smoke.mjs:227
eq(h.routes.length, 3, '三条路由挂上了（status / config / selftest）')
```
index.js:2101-2206 的 routes 数组实有 `/ui`、`/status`、`/config`、`/selftest` 四项，全部经 webServer.register 挂上（:2210）；smoke 全文无 `/dsh-remember/ui` 引用。
触发条件与后果：跑 `node tools/smoke.mjs` 首屏即红，exit 1。门常红 = 安全网失效：真回归会被淹没在已知红里（README「五分钟上手」第 4 步点名这个命令）。
建议修法：断言改 4 并补 `/dsh-remember/ui` 的 GET 200 断言（顺带钉 ui.html 非空）。
置信度：确证（静态控制流；按审查纪律未实际运行，但断言与注册数是纯计数事实）。

**R1D-03 | P1 | dsh-remember/tools/smoke-client.mjs:305,313-325,349-372,405-419,422**
问题：client 冒烟整把钉子停在**星图重设计（2026-11-29 第二幕）之前**的 client.js 上——钩子种子序号、已删除的 UI 文案、旧超时值三重漂移，静态逐条核对约 **25 条断言必红**。
证据（三类漂移各举一例）：
1. 钩子种子按旧布局喂：`render([status, '', form, false, '', ALL_OPEN, null, false])`（:305）里的 `ALL_OPEN`/`DEFAULT_FOLDS` 想喂 folds，但现役 RememberSection 在 5/6 位插入了 `selectedId/showPrivate`（client.js:924-925）——fold 种子实际落到 selectedId 上，folds 恒为初始全关，「全折开」从未发生；整页渲染的 `fullSeed`（:406）注释自称「12 hooks：hub×4 + 记得段×8」，现役 HubSection 自身已有 11 个钩子（:1589 新增 skyOpen 顶进第 1 位），status 种子错位到 flipMaster、RememberSection 的 status 槽（11）拿到 null → 整页断言的「记得段总览在场」（:415）「五组在场」（:416）全落空，且 `!hubText.includes('正在读')`（:419）直接反向必红。
2. 断言已删除的 UI 文案：`'总览'`（:313,415）、`'账本 1 条（活着 1 · 按住 0）· 原话 1 行'`（:315）、`'总开关：账本开着'`（:321）、`'测一下：读写通不通'`（:325）、`'▾/▸'` 折叠符（:351-355，现役是 '▶' + CSS 旋转）、观测台卡（:359-369，folds 全关时根本不渲染）——grep 证实这些字符串在现役 client.js 渲染文本里零出现（仅存在于注释）。
3. 常量漂移：`code.includes('AbortSignal.timeout(4000)')`（:422）vs 现役 `AbortSignal.timeout(8000)`（client.js:1605）；`formFrom 键集 == EDITABLE 全集`（:239）vs lib/config.js:64 新增的 `conditionsEnabled` 不在表单 56 键里（56 vs 57，见 R1D-08）。
触发条件与后果：跑 smoke-client 即红、exit 1——与 R1D-02 同病：client 回归钉实际失效，等价于「没钉」；注释里「灯纪律不变」的口径还会误导后来者。
建议修法：按星图后的现役形状重写本文件——钩子种子改为按语义对位（或在 client.js 导出一张 `HOOK_LAYOUT` 序号表供测试对表，防再漂）；文案断言换成 HUD 现役锚点（健康行/顶栏/星档案/时间线）；超时断言改 8000；键集断言与 R1D-08 一并处理。
置信度：确证（逐条静态核对字符串与钩子序；未实际运行）。

---

### P2

**R1D-04 | P2 | dsh-remember/tools/dryrun-client.mjs:156-178**
问题：三遍渲染闸的「HubSection 合并渲染」路径没喂到数据——client.js 后加的 `skyOpen` 钩子（client.js:1589，插在第 1 位）把 dryrun 注释里那张钩子序号表整体顶后一位，注入点 `hubStates[10] = fakeStatus`、`hubStates[12] = hubForm` 分别命中 flipMaster 和 RememberSection 的 **error** 槽。
证据：
```js
// dryrun-client.mjs:156-158（注释）
//   HubSection 自身：0=res 1=flip 2=cfgs 3=open 4=poll 5=loadCfg 6/7=effect 8=save 9=flipMaster
//   RememberSection 续挂：10=status 11=error 12=form ...
// :177-178
hubStates[10] = fakeStatus
hubStates[12] = hubForm
```
现役顺序：HubSection 0=res 1=skyOpen 2=flip … 10=flipMaster；RememberSection 续挂 11=status 12=error。于是 pass2 里 res 仍为空、status 槽为 null、error 槽被表单对象污染 → 内嵌 RememberSection 走「连不上」早退分支；`flipMaster` 槽被换成普通对象（渲染期不被调用，故不炸、钩子数恒定、闸保持全绿）。
触发条件与后果：**两次空白页事故的那条路径（HubSection 内嵌 RememberSection 的数据到位全量渲染）恰好是现在没被照到的那条**；solo 三遍（:197-212，status 在 0 位喂对了）遮住了这个缺口，闸绿灯给人「已覆盖」的错觉。序号注释还会把下一个按同样方式改 client.js 的人带进沟里。
建议修法：注入改按语义对位（导出布局表或用「先渲染一遍记录每槽初值类型再回填」的方式）；补一条断言：HubSection pass2 的渲染树里必须同时出现星图与观测台锚点文本（防「内嵌段早退」再次静默发生）。
置信度：确证（钩子序逐位对过 client.js:1585-1592/916-990）。

**R1D-05 | P2 | dsh-remember/commands/status.mjs:296,414,434,420,447,673-674**
问题：/status 是全站轮询最密的热路径（client.js:942 每 5 秒、client.js:1658 每 5 秒、ui.html:1143 每 5 秒，三口同时开时每 5 秒 3 次），而 buildStatus 每拍做**多份全量文件读 + 整本 JSON.parse**：
- `pullEmotion(t)`（:296）内部 `intentAllEvents` + `fastAllEvents` 各整读整解一遍（emotion.mjs:219-228/209-216 → io.js readJsonLines，无任何缓存）；
- fast 块（:414）与 intent 块（:434）**再各整读一遍**（同一拍第二遍）；
- `countLines(book.files.intent)`（:447）、`countLines(book.files.fast)`（:420）又把两个文件按 UTF-8 整串读一遍（io.js:255-265）；
- `rawLines/rawEchoes`（:673-674）对 **append-only 无上限的 lines.jsonl** 与 echo.jsonl 每拍全文件读。
证据：core/protocol/io.js:128-142（readJsonLines 每次全读全 parse）、:255-265（countLines 全读）；index.js:2090-2092 明确「/status 不做结果缓存」的决策（理由是构建带游标副作用——该顾虑成立，但不免除读侧代价）。另：emotionState 的 2 秒 TTL（emotion.mjs:79-92）短于 5 秒轮询间隔，跨拍永远 miss，foldEmotion+coefficients 每拍对 5 万行级情绪账各跑一遍（拍内两次调用间倒是命中）。
触发条件与后果：账本行长起来之后（意图副本随聊天量增长、原话层只增不减），/status 延迟与宿主单线程占用随账本体量线性涨——正是 11-29 热修在 client 半边绕着走（串行错峰、闸放宽到 8s/30s）的那口锅，根因这半边没动。
建议修法：①把「拉取（推进游标）」与「读数」分离——/status 不再调 pull*，拉取只归心跳，读数改吃内存索引（book.intentIndex/fastIndex 已在内存）；②rawLines 这类计数改增量（记上次 count + 自读偏移）或降频；③intent/fast 块复用 pullEmotion 已经读出的那一遍结果。
置信度：确证（读点逐个对过 io.js 实现）。

**R1D-06 | P2 | dsh-remember/tools/exam/run.mjs:57-69（dynamic.mjs:79-85 同）**
问题：考卷「跑分必须 mirror 生产」只兑现了负题半边。正题侧既不戴 MIN_RELEVANCE 生产闸、也按纯 relevance 排序；生产 `searchNodes`（core/memory.js:1376-1384）是「relevance < 0.12 的整条剔除 + 按 `激活×0.25 + relevance` 混合排序」。
证据：
```js
// run.mjs:58-59（正题：无阈值、纯 relevance 排序）
const ranked = [...rankByQuery(nodes, c.q).entries()]
  .sort((a, b) => b[1].relevance - a[1].relevance)
// run.mjs:74（负题：有生产闸）
    .filter(([, r]) => r.relevance >= MIN_RELEVANCE)
// 生产：memory.js:1380-1383
    if (!rel || rel.relevance < MIN_RELEVANCE) continue
    hits.push({ node: n, score: rank(n, now) * 0.25 + rel.relevance, ... })
    hits.sort((a, b) => b.score - a.score)
```
触发条件与后果：两个方向的偏差都存在——期望条 relevance 低于 0.12 时考卷可能计 hit 而生产翻不到（R@5 偏乐观）；高激活的弱相关条在生产里能压过考卷里的第一名（MRR 偏乐观或偏悲观）。基线 B 与门数用同一把尺测出、内部自洽，但考卷对「生产检索质量」的证明力打了折，头注「跑分必须 mirror 生产」与实现不符。
建议修法：正题复用 searchNodes 本体（或至少补 MIN_RELEVANCE 过滤 + 同款混合排序）；若刻意只量「相关性排序」，把头注口径改成如实陈述，别挂着 mirror 的名。
置信度：确证（两侧代码逐行对过）。

**R1D-07 | P2 | dsh-remember/client.js:1594-1660（ui.html:1055-1058 同病）**
问题：轮询没有在飞闸。HubSection 的 poll 是串行三路、每路 8 秒超时，最坏 24 秒一拍，而 `setInterval(poll, 5000)`（:1658）不看上一拍完没完——宿主一慢，多轮 poll 并行叠加，恰是「串行错峰」修复想避免的形状。ui.html 那边更直接：`Promise.all` 三路并行（remember 30s / body·bridge 8s）+ 5 秒 interval，同拍重叠时最多三份 /status 拉取在飞。
证据：client.js:1600-1616（for...of 串行 await，无 inFlight 守卫）、:1656-1660（interval 无条件触发）；ui.html:1055-1058（Promise.all 并行）+ :1143（interval）。
触发条件与后果：只在宿主忙/单路超时的坏时候发作——灯闪、服务端排队加长、8 秒闸成片超时（11-29 热修日志里的老症状换个姿势回来）。
建议修法：poll 入口加 `if (polling) return` 一行闸；ui.html 同款（或降频到 10s）。
置信度：确证（interval 与 await 语义直接可推）。

---

### P3

**R1D-08 | P3 | dsh-remember/client.js:628-756 + lib/config.js:64**
问题：`conditionsEnabled`（待众缘开关）在 EDITABLE 白名单里（lib/config.js:64），但设置页表单 56 键不含它——面板改不了这个开关；smoke-client 的 1:1 对表断言随之必红（并入 R1D-03 计数）。
建议修法：要么 formFrom/formToPatch/emptyForm 补齐这键（五组里给个位置），要么从 EDITABLE 收走、口径写明「手改 config.json」。
置信度：确证。

**R1D-09 | P3 | dsh-remember/index.js:482-486,921-932**
问题：批 A 清理后的孤儿与手误：`hardAudNodes` 死副本（全文件仅定义无调用，段级受众闸唯一实现在 commands/status.mjs:90）；「叫醒」注释块连续贴了两遍（921-932）。
建议修法：删死副本与重复注释（index.js:914-919 自己说了「死副本没有 conditions 语义，谁顺手接回去待众缘就静默失效」——留着就是给「顺手接」留门）。
置信度：确证。

**R1D-10 | P3 | dsh-remember/index.js:1846**
问题：transform 工具描述「五类不收」实列四类（self/habit/curiosity/skill；write.mjs:245 的拒单列表也是四类）。
建议修法：描述改「四类」，或补上真想挡的第五类。
置信度：确证。

**R1D-11 | P3 | dsh-remember/commands/write.mjs:134-136 vs remember.mjs:443-446**
问题：同族两口径——原话层（lines.jsonl）写失败，remember 会把「溯源缺一行」写进回执 notes，forget/narrate/transform 只 log 不出声（forget 的 catch 连 log 都没有）。
建议修法：对齐 remember 的口径（失败进回执），毕竟「节点已记、溯源缺行」正是要出声的那类事。
置信度：确证。

**R1D-12 | P3 | dsh-remember/commands/emotion.mjs:127,435,451**
问题：三处按 UTF-16 code unit `slice(0, N)` 截文本（情绪事件 text、违熏 actual、违熏原话层行），emoji/扩展区字符会被劈出半个代理对——recall/remember 同文件族里都已经用 `cutByCodePoints`，这三处是漏网。
建议修法：换 `cutByCodePoints`（core/memory.js 已导出，emotion.mjs 本就 import 了）。
置信度：确证。

**R1D-13 | P3 | dsh-remember/ui.html:915**
问题：星档案「成于」把多情境 `join('<br>')` 后**整体**过 `esc()`——`<br>` 被转义成字面文本，多情境换行显示成「…&lt;br&gt;…」。
建议修法：先逐段 esc 再 join('<br>')。
置信度：确证。

**R1D-14 | P3 | dsh-remember/client.js:1618**
问题：HubSection 每拍 poll 往控制台 `console.error` 一行结果（5 秒一条）——网络诊断的初衷好，但常驻面板时控制台被灌满，把真错误淹没。
建议修法：只在 `cur?.error || staleMs` 时输出（或挂 debug 开关）。
置信度：确证。

**R1D-15 | P3 | dsh-remember/commands/recall.mjs:140-148**
问题：`query + kind` 组合检索是「先按 limit 截断、再按 kind 过滤」，kind 命中的条可能被无关条挤出 limit 导致结果欠额（不带 query 的路径是 kind 进 rankNodes 内部，无此问题）。疑为「回执逐字不变」保真的历史行为，但工具描述没提这层。
建议修法：待核 index.js 旧闭包确认是否历史保真；若是，描述里写一句「带 kind 时先按相关性截断」；若不是，把 kind 传进 searchNodes。
置信度：待核（旧闭包未逐字比对）。

**R1D-16 | P3 | dsh-remember/tools/exam/run.mjs:38**
问题：`--draft` 依赖 `tools/exam/draft.jsonl`，仓里没有这个文件——fresh clone 上跑 `--draft` 直接 ENOENT 崩溃（fail-closed 不算错，但报错体验差，且头注没说 draft 卷刻意不入仓）。
建议修法：文件缺失时给出人话（「draft 卷不入仓：按 ADR-0007 在本地养」）。
置信度：确证。

**R1D-17 | P3 | dsh-she/cordis.patch.yml:3-12（README.md:34-43 同）**
问题：①根 README 与 dsh-she README 宣称「附一份 cordis patch：按『识』的顺序把三家的段排进系统提示词，不用你手动对 order」——patch 实际只有三条 `insert` + 空 config，**没有任何 order 配置**；「识的顺序」今天是靠各插件默认 sectionOrder 凑成的（remember 8660-8720，dsh-body fast 8750 / 主段 8800，见 dsh-body/index.js:103,581），默认值一改或用户覆盖一个 order，捆绑包就不再兜底。②dsh-she README 的工具表停在「六件工具」，现役是九工具（vikarma/narrate/transform 缺席），与根 README「九个工具」口径不一致。
建议修法：要么 patch 里真写 order（insert 条目的 config 或宿主支持的排序面），要么 README 把「不用手动对 order」改成如实描述「默认 order 已按识排好，改请对 8660-8800 刻度」；工具表更新为九件。
置信度：确证（patch 全文 + 两侧 README + dsh-body 默认值逐一对过）。

---

## 三、测试盲区

1. **exists/契合路的命令层零覆盖**：activation.test.mjs:138 用假 `exists` 直接喂 `fitAxis`，commands.test.mjs 无 exists/fit 断言——ledger.mjs 的 `scopedExists`（含 R1D-01 的 ReferenceError）整套测试看不见。建议：加一条「真文件在账本目录 → path 轴 > 0」的端到端钉。
2. **两条冒烟必红 = 两张安全网实际缺席**（R1D-02/03）：smoke 管 index 契约、smoke-client 管 client 契约，现在都在狼来了状态；ui.test.mjs 倒是跟着星图更新了（stars 契约有钉），三把尺只剩一把是好的。
3. **dryrun 闸的覆盖声明与实际覆盖不符**（R1D-04）：solo 三遍绿 ≠ 合并渲染绿；effect 不执行（fetch/interval 不跑），轮询/超时/粘性逻辑在 UI 层无任何测试。
4. **/status 性能无回归尺**：R1D-05 那类「账大了每拍全量读」没有耗时断言（buildStatus 里有 echoScanMs 观测点，但只测 echo 一路，且无阈值门）。
5. **考卷门的护栏**：`--gate` 的 exit code 挂得住，但 `--file` 可指任意账本（无账本指纹/最小规模校验，输出里有 `ledger: nodes.length` 可人工核）；`--draft --gate` 会拿冻结阈值判草稿卷（更严不是漏洞，但「在 draft 上调参过线 → 宣称过门」的流程洞存在——门只在默认 frozen 卷上有意义，建议 ADR 里写明验收只认默认命令行）。
6. **并发钉**（十二查 #12）：client 双 poller 叠加（R1D-07）、HMR 双实例下的命令层并发，在 tools 层没有并发钉（smoke 是单线程假宿主）；十二查 #12 说「修复必须带并发钉」，client 半边的热修目前没带。
7. **privacy 面**：privacy.test 钉了 recall 深观过滤，但 status.stars 全量下发（含 private 全文 1200 字，操作者面 by design）没有对应的「注入面不带正文」断言；若未来 stars 被复用到别的面，这层约定无测试护栏。

## 四、改进建议（按杠杆排序）

1. **修三张红网**（R1D-01/02/03/04 一起）：ledger 补 import + 特征测试；smoke 路由数 + /ui；smoke-client 按现役形状重写（钩子布局表导出是对漂移的根治）；dryrun 注入改语义对位 + 合并渲染断言。这一组做完，client/index 两侧的回归防护才真的在场。
2. **/status 减负**（R1D-05）：拉取与读数分离（读侧吃内存索引），rawLines 增量计数。这是灯案家族的根治位，client 半边的 8s/30s 闸只是止痛片。
3. **考卷 mirror 补全**（R1D-06）：正题过 searchNodes 本体；顺手把 `--gate` 的账本规模/hash 护栏写进输出。
4. **轮询在飞闸**（R1D-07）：client.js 与 ui.html 各一行。
5. **小扫除**（R1D-08 至 R1D-17）：一次批清——conditionsEnabled 进表单或出白名单、死副本/重复注释、五类→四类、原话层失败口径、三处 cutByCodePoints、`<br>` 转义、console 降噪、--draft 人话报错、dsh-she README/patch 口径。
6. **结构注记**：client.js 的「RememberSection 函数直调并入 HubSection」模式是两次空白页的土壤，dryrun 注释里已如实记录；建议在 client.js 头注也留一行「任何新 useState 必须同步 dryrun 布局表」，把约定钉在两个文件里而不是一个。

—— R1-D 审查员（命令与面）

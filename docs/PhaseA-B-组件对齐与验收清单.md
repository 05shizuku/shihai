# Phase A+B 组件对齐与验收清单

> 维护者 2026-12-06 决策：保留已落地视觉（`b11f4a4`，不回滚）；接受 `b1bf515` 为 v1.0 候选基准；
> 四条硬约束为验收红线；**组件对齐必须逐页核对，不得全局替换 CSS**；先审清单再进代码。
> 本文档为审定稿——**未获批准前不动 index.html**。

## 0. 前置事实核对（2026-12-06 实测）

| 项 | 实测状态 | 说明 |
|---|---|---|
| `agent-team-profile` | **未挂载**（desktop profile 依赖无此项、cordis.yml 无相关行） | 团队工具能力来自 **DSH 原生会话级 agentTeam**（session_projcache 的 `agentTeam` 字段）；UI 团队面板**不改变** Amikar 能力面 ✓ |
| 已落地视觉 | `b11f4a4`（token 级） | CDP 实测：body rgb(11,15,26)/nav rgb(16,23,41)/激活渐变生效；web 54/54 绿 |
| 规范基准 | `docs/amikar-design-system-v1.0.md` + `docs/amikar-theme.css`（`b1bf515`） | 规范与兼容层职责分离 |

## A1. 现有页面与旧类名盘点（不遗漏、不误改语义）

### 视图层（7 个，中栏互斥）

| 视图 | 容器 | 现用类名 | 语义 |
|---|---|---|---|
| 对话 | `#flow` + `#bar` | `.msg .ctx .tool .row` | 消息流/工具动作行/输入条 |
| 任务卡 | `#tasksview` | `.trow .tlist .tdetail .tab` | 识海任务卡（CAS/依赖/证据） |
| 运行轨迹 | `#tracesview` | `.rrow .rlist .rdetail` | 执行记录（team/sub 事件投影） |
| 团队空间 | `#teamview` | `.tvwrap .tvmain .tvside .mcard .bcard .bcol .eev .ovcard2 .leadcard .flowarrow` | team/* 只读投影 |
| 记忆 | `#memoryview` | `.sgroup .mta .mres .srow2` | MEMORY.md + 账本检索 |
| 设置 | `#settingsview` | `.setnav .setbody .sgroup .srow .sk .sv .snote` | 预算/执行面/关于 |
| 星图 | `#starview` | iframe | /web/star 全屏 |

### 面板层（5 个 details，左栏转发）

`#overview`（.ovcard/.ovcards/.osrow/.crow）、`#dash`（.crow/.mrow）、`#osrules`（.srow）、`#urge`、`#bridge`——open 时占据中栏（`body.has-nav #x[open]` 规则组）。

### 组件类（当前真实清单，34 个选择器）

`.btn .cbtn .pill .sbtn`（按钮族）/ `.sgroup .ovcard .ovcard2 .card`（卡片族）/ `.srow .osrow .crow .mrow .row`（行族）/ `.trow .rrow .nbrow .brow .feedrow`（列表行族）/ `.mcard .bcard .leadcard .tvcards .bcol`（团队族）/ `.tab .setnav`（导航族）/ `.hint .snote .meta`（弱文字族）

## A2. 组件映射与对齐表（逐项，禁止全局替换）

| # | 现类名 | 位置 | 映射目标（设计系统） | 改动 | 风险 |
|---|---|---|---|---|---|
| 1 | `.btn` | 全站 | `--radius-sm` + border-default + hover bg-hover | token 级 | 低 |
| 2 | `.cbtn` | 输入条送出 | `.btn-primary`（渐变+glow） | 组件级 | 低（仅视觉） |
| 3 | `.sgroup` | 设置/记忆 | `.card`（bg-panel + border + r-lg + shadow） | 组件级 | 中（面板内边距链） |
| 4 | `.ovcard/.ovcard2` | 总览/团队 | `.card` 变体（数字放大 24px） | 组件级 | 低 |
| 5 | `.trow/.rrow` | 任务卡/轨迹 | `.card` 变体 + 选中 border-active | 组件级 | 中（选中态语义保留） |
| 6 | `.mcard/.leadcard` | 团队成员 | `.task-card` 变体（Lead 高亮 border-active） | 组件级 | 中（状态色映射） |
| 7 | `.bcard/.bcol` | 团队看板 | `.task-card` + `.progress`（依赖数→徽章） | 组件级 | 中 |
| 8 | `.pill` | 顶栏册名/健康 | 保留胶囊；状态点用四状态色 | token 级 | 低 |
| 9 | `.tab` | 任务卡筛选 | 保留；激活 bg-hover→brand 10% | token 级 | 低 |
| 10 | `.nbrow` | 册树 | 保留布局；激活渐变 + 文字 primary | token 级 | 低 |
| 11 | 进度条（团队 Phase C 起用） | 团队资源 | `.progress`（cyan→indigo） | 新增 | 低 |
| 12 | 时间线（轨迹页） | 轨迹 | `.timeline`（48px 时间列） | 组件级 | 中（现有 rrow 列表可渐进） |
| 13 | `.hint/.snote/.meta` | 全站 | text-muted/secondary | token 级 | 低 |
| 14 | `.eev` | 团队事件流 | 保留（左线 2px border-default） | 无改 | — |

**红线**：每次只动一个页面的映射（提交粒度=页面）；改完跑 `web.test` + CDP 截图核对；任何一页不通过就单独回滚该页。

## A3. 三栏布局与响应式核验清单

| # | 核验点 | 当前实现 | 判定 |
|---|---|---|---|
| 1 | 左栏唯一导航（无 tabs） | ✅ viewtabs 已删 | 通过 |
| 2 | 中栏视图从工具栏 44 起 | ✅ 全部 top:44 | 通过 |
| 3 | 右栏可收 | `#sidebtn` toggle side-open | 待核：收起后中栏是否全宽 |
| 4 | 册树可点可滚 | navbooks flex:1 min-height:180 | 通过（CDP 615/180） |
| 5 | 窄态（68px）图标模式 | nav-wide 切换 | 待核：窄态下新加项（团队/维护者/更多）图标可见 |
| 6 | 面板铺满无透字 | open 规则 top44+bg-root | 通过（CDP 44→794 纯色） |
| 7 | 底部状态栏真实数据 | foot 三灯 + usage 实测 | 通过 |
| 8 | 窗口缩窄（1200/900） | 无专门断点 | **待补**：设计系统有 responsive，识海未接 |

## B1. 团队只读面板核验清单

| # | 核验点 | 数据来源（实测） | 判定 |
|---|---|---|---|
| 1 | roster 来自 Lead 会话日志 | `/web/team?sid=` → team/member 事件 | ✅（0 teammate 时空态） |
| 2 | 任务看板来自 team/task | 同上（CAS 快照后行覆盖） | ✅（0 任务时空态） |
| 3 | 事件流来自 team/* 全事件 | events[] 倒序 200 条 | ✅（team/mode 实案显示） |
| 4 | Lead 卡 | 固定渲染（TeamId=SessionId 语义） | ✅ |
| 5 | 成员 Token 分账 | **未接通**（Phase C） | ⏳ 占位文案「Phase C 接通」 |
| 6 | 空态引导 | 「团队还很安静…去对话创建」 | ✅ 不直接创建（只读边界） |
| 7 | 错误态 | 端点 500/网络失败 → 显示 error 文本 | ✅ |
| 8 | 数据追溯 | 每卡含 id/owner/rev/status；事件含时间+类型 | ✅ |

## B2. 空态/错误态/数据追溯总表

| 场景 | 期望 | 现状 |
|---|---|---|
| 无 teammate | 空态文案 + 保留 Lead 卡 | ✅ |
| 无任务 | 「板上还没有任务」 | ✅ |
| 无事件 | 「还没有协作事件」 | ✅ |
| 端点不可达 | 显示错误全文（不吞） | ✅ |
| sid 缺失 | 「读不到 Lead 会话 id」 | ✅ |
| 数据缺失（Token/进度） | 「暂无数据」占位，不估算 | ✅（Phase C 前占位） |

## 验收标准（红线）

1. **功能不回归**：`web.test 44 + web-books 10 + subloop 10 + tools 9 + taskboard 10 + budget 13 + prompt 4` 全绿。
2. **四条硬约束**：团队=真实数据 / 任务卡不与 DSH 混 / 记忆星图不套任务卡 / 右栏可收+底栏真实。
3. **视觉核验**：每页 CDP 截图对比设计系统（token 一致性）。
4. **可逐项回滚**：每个页面映射单独提交，独立 revert 不影响其它页。
5. **能力面不变**：`agent-team-profile` 保持未挂载；UI 不写团队引擎。

## 文件范围（本轮只允许）

- `shell/web/index.html`（逐页组件映射）
- `shell/test/web.test.mjs`（钉子随设计变更同步）
- `docs/amikar-design-system-v1.0.md`（如有发现则补差异记录）

**禁止**：改 `shell/web.mjs` 端点语义、改 `taskboard.mjs`/`subloop.mjs`、动 profile 挂载、全局 CSS 批量替换。

## 实施批次（批准后执行）

| 批 | 内容 | 验收 |
|---|---|---|
| A-1 | 设置页 + 记忆页组件对齐（.sgroup→card 体系） | 两页截图 + 测试绿 |
| A-2 | 总览 + 团队页卡片对齐 | 同上 |
| A-3 | 任务卡 + 轨迹页行族对齐 | 同上 |
| A-4 | 响应式断点接入（1200/900） | 缩窗截图 |
| B-1 | 团队面板核验项 1-8 逐条打勾 | 核验表签署 |
| B-2 | 空态/错误态实景演练（造 3 场景） | 截图三张 |

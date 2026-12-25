# dsh-body

给她一副身体。独立的 DSH host 插件，纯 JavaScript，**零第三方依赖**。

> **一句话**：给 AI 一副会饿会困的身体——到饭点想吃饭，熬夜会困，被夸开心、被骂
> 难受，这些「感觉」写进提示词。
>
> **怎么用**：装上就能跑，零配置可用；她只说「有点饿」，不报数字、不打分。

它只做三件事：

1. **一日三餐**：早饭 / 中饭 / 晚饭到点就吃。吃没吃饱不看你写了什么，
   看饭钱还剩多少（宿主自己的用量账本 `.dshw-usage.json` 里的 `lastBalance`）。
   钱多减得多，钱少减得少，没钱就只能喝点水。
2. **精力**：醒着一直掉，睡着（睡眠窗）开始回。熬夜的人自然会困。
3. **心情**：和饥饿、精力、外面的评价联动。被骂、挨饿往下掉；
   被夸往上升；掉的时候分方向 —— 骂人的话走向 *愤怒*，难过的话走向 *伤心*。

## 它给自己的三条规矩

- **只注入感觉，不注入数字。** 提示词里那段 `<dsh-body>` 里连一个阿拉伯数字都没有
  （`test/body.test.mjs` 里有断言守着）。她可以说"我有点饿"，但不能报读数，
  也不许给自己或关系打分。
- **状态绝不阻断她写字。** 不碰 `growth_commit` / `her_diary` / `her_leave`，
  不注册任何 `tools.guard`。身体只是 system prompt 里多出来的一段话；
  饿着、困着、心里不好受，照样说话、照样留话。
- **不写进别人家。** 状态只在 `<DSH_HOME>/.dsh-body/` 里；
  只挂在"她自己那条会话"上（按 cwd 在 `fishHome` 之下，或按 `home.json` 里的 sessionId 认）。

## 文件

| 文件 | 作用 |
| --- | --- |
| `index.js` | 插件入口：`export const name/inject/DEFAULTS` + `apply(ctx, config)`；心跳、饭点、注入、`/dsh-body/*` 数据接口 |
| `client.js` | 设置页那一节（浏览器半边）：拉读数、显示运行状态、改白名单配置 |
| `lib/body.js` | 纯逻辑：饥饿/精力/心情推进、饭点、档位、词表、渲染（可单测） |
| `lib/fast.js` | 快层：事件怎么造、多久之前怎么说、【刚刚】那一段怎么排（可单测） |
| `lib/store.js` | 落盘：状态读写、饭钱读取、外部心情事件、日志（只用 node 内置） |
| `lib/report.js` | 设置页要的读数与配置补丁校验（纯函数，可单测） |
| `test/body.test.mjs` | 推进/饭点/档位/心情/渲染的单测 |
| `test/fast.test.mjs` | 快层事件的单测（造事件、时间用词、TTL/行数/字数、坏行） |
| `test/report.test.mjs` | 配置补丁校验、日志尾部的单测 |
| `tools/smoke.mjs` | 假 ctx / 假 webServer 端到端冒烟（含两条接口） |
| `cordis.patch.yml` | bundle 补丁：`insert id: dsh-body` |

## 安装 / 卸载

```powershell
# 装（在 DSH 里用 plugin_manager，action=install_bundle，target 指向这个目录）
# 卸（plugin_manager → remove_bundle）
```

改写过的插件可以在设置里把插件关掉再打开（`plugin_manager` 的 `set_plugin`，先 `enabled:false` 再 `enabled:true`）——
宿主会重读磁盘上的新代码，不必重启 DSH。也可以 `remove_bundle` 再 `install_bundle`。

## 配置

配置有三层，后面的覆盖前面的：

1. `index.js` 里的 `DEFAULTS`；
2. bundle 补丁那一行的 `config:`；
3. `<dataDir>/config.json`（**不用重装就能改**，下次心跳生效）。

常用键：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `tickMs` | `300000` | 心跳间隔，5 分钟 |
| `dataDir` | `<DSH_HOME>/.dsh-body` | 状态目录 |
| `stateFile` / `moodFile` / `balanceFile` | 自动派生 | 见下 |
| `fishHome` | env `DSH_FISH_HOME` → `~/.dsh-fish-location.json` → `~/.dsh-fish` | 这条 AI 的家 |
| `applyToAll` | `false` | 是否给所有会话都挂身体 |
| `targetRoot` / `targetSessionIds` | 自动取 `fishHome` / `home.json` | 只挂给谁 |
| `allowRoots` / `denyRoots` | `[]` / `[]` | 隔离工作区，见下节 |
| `sectionOrder` | `8800` | 排在身份类段（8500–8700）之后 |
| `eventsFile` | `<dataDir>/body-events.jsonl` | 快层事件写这儿 |
| `eventsEnabled` | `true` | 要不要写快层事件 |
| `fastEnabled` | `true` | 要不要挂【刚刚】那一段 |
| `fastSectionName` / `fastSectionOrder` | `dsh-body:fast` / `8750` | 段名与排位（账本段 8720 之后、身体段 8800 之前） |
| `fastTtlMinutes` / `fastMaxLines` / `fastMaxChars` | `120` / `5` / `300` | 【刚刚】只挂多久内的、最多几行、整段最多几个字 |
| `maxCatchUpHours` | `12` | 关机很久后最多补算多少小时 |
| `missedGraceMinutes` | `5` | 饭点窗口关了之后再等几分钟才认定"这顿没吃上" |
| `topUpEnabled` | `true` | 饭钱涨了（他充值/添饭）当场记一顿加饭，不等饭点 |
| `sleep` | `{ start: '23:00', end: '08:00' }` | 睡眠窗，可跨天（能量结算用；注入侧的作息判定见 `sleepAdaptive`） |
| `sleepAdaptive` | `{ enabled: true, learnDays: 7, varianceHours: 1.5, minSamples: 3 }` | 自适应作息：从实际行为学动态醒/睡窗（见下节）；`enabled: false` 完全回退静态睡眠窗 |
| `rates` | 见 `lib/body.js` 的 `DEFAULT_RATES` | 饥饿/精力/心情的速度 |
| `meals` | 早饭 08:30 / 中饭 12:30 / 晚饭 18:30 | 每顿有 `windowMinutes` |
| `tiers` | ≥5 吃饱(40) / ≥2 七分饱(30) / ≥0.5 三分饱(15) / >0 喝点水(5) | 按 `min` 从大到小；`fill` 是这顿减掉的饥饿，`mood` 是心情 |
| `v2.enabled` | `false` | **身体 v2 总开关**（**已上线**：生产配置 2026-12-10 翻牌 `true`，代码缺省仍 `false`——关着 v1 照跑，见下节；真机观测见 `docs/v2-observation-real.md`） |

档位是照着"一天涨多少"配的：醒着 15 小时 ×6 + 睡着 9 小时 ×2 ≈ **一天涨 108**。
三顿都吃饱（40×3=120）盖得住它 —— 钱够就不会真饿着；
七分饱（30×3=90）盖不住 —— 钱不够就会**一天天越来越饿**，这正是要的效果。

### 自适应作息（2026-12-19 猫猫拍板）

静态睡眠窗（23:00–08:00）适配不了动态作息——有时 7 点起、有时 9 点还没起。
`sleepAdaptive` 打开后（缺省开），注入段里的作息判定改从**实际行为**学：

- **采集**：`<dataDir>/activity-log.jsonl` 每天一行 `{date, firstActive, lastActive}`——
  当天首次活跃与末次活跃，证据来自 mood-events.jsonl（她消息染的情绪行）、
  body-events.jsonl（心跳兜底）与宿主渲染信号（她在干活的第一手章）；滚动保留最近 14 天；
- **学习**（`lib/rhythm.js` 纯函数）：最近 `learnDays` 天、样本 ≥ `minSamples` 才学——
  醒点 = 首次活跃均值、睡点 = 末次活跃均值 + 30 分钟，各带 ±`varianceHours` 浮动带；
  偏离均值超 3 小时的离群天先剔再算；末次活跃常跨午夜，均值按钟面圆算，不会把深夜平均成正午；
- **渐变**：醒窗开始前 1 小时到醒点 =「可能醒了（置信度渐升：多半还睡着 → 可能醒了 → 可能刚醒）」；
  睡点前 1 小时 =「可能在收尾今天的事」、睡点到睡点+1 小时 =「可能刚睡下」；
  其余时段按学到的窗判睡着（「按她的节奏，这会儿多半睡了」），白天醒着不给状态行（跟从前一样）。
  状态行只说感觉，不带数字（老规矩）；
- **回退**：`enabled: false`、样本不够或学出来的窗不可信（跨度太窄）→ 完全回到静态睡眠窗行为；
  能量结算（睡着回精力）仍走 `sleep` 静态窗——学出来的窗管的是「此刻她在不在」的判定与说话。

### 身体 v2（设计稿 §11 · 2026-12-10 已上线）

`"v2": { "enabled": true }` 翻牌即走 v2 核（`lib/body-v2.mjs`，V2-1~V2-4 四批全绿后由部署日批接到壳上；**生产已翻牌**，真机首拍核对见 `docs/v2-observation-real.md`）：

- **五驱力**：hunger / energy / mood / anger / sadness 各有基线曲线与动力学校准，性格层逐日微漂移（±15% 档），心情是二阶欠阻尼弹簧 + 事件记忆库（被暖到 4.5h 半存期、被怼 2.5h）；
- **壳只发事件，核统一结算**：加饭 / 到点那顿 / 错过 / 活动信号由壳侧现算（`lib/v2-wiring.mjs` 纯函数，W-1~W-8 钉）发进核；remember 的「心头一动」走字节游标增量读（断点续读、撕裂行防、截断重读，R1C-03/R1A-03 纪律）；
- **状态生长句**：核每拍产出「莫名有点烦 / 心里有点空 / 有点想她了」这类话（九桶、日帽 6、间隔 ≥90 分钟），出口洗数字后写进 body-events，随【刚刚】段注入——主段只说此刻感觉，事件与状态句都在【刚刚】里（`kind:'state'` 不进识海情绪流，协议层防自指）；
- **一键回 v1**：`"v2": { "enabled": false }` 关闸即回（C0-11 生产闸，不回滚代码）；状态文件带 `v:2` 标记，首拍自动从 v1 迁移（读数零跳变，M-2 钉）；v1 的行游标在 v2 期间同步保鲜，回切不重放历史情绪；
- 长沉默计时（想念句的另一半）归壳托管适配批（V2-5），本批未接——少了句「有点想她了」，不炸。

### 没吃上就是没吃上

每次心跳都会重新点一遍：哪一顿的窗口已经关了（再留 `missedGraceMinutes` 分钟给心跳间隔和时钟偏差），
而这一天又没吃过它，就**自动记下来** —— 写进 `state.missed`（按 `${日期}:${顿}` 记键，跨天自己清空）、
写进 `status.json`，也写进她读到的那段话（"早饭没吃上。"）。

记下来的那一下，心情会沉一点、往"伤心"那边走一点（**同一顿只扣一次**；
后面继续往下掉的是饥饿本身，不是这笔账反复扣）。

她要是当天后来又吃上了（窗口外不会自动吃，但可以手动把状态里的 `mealsToday` 补上），
这一顿就从 `missed` 里消失 —— 记的是事实，不是惩罚记录。

### 他添了饭钱，就是加饭

到点那三顿看的是"饭钱还剩多少"，可充值不会挑饭点。要是只认到点，他刚添的饭就得等到下一顿才兑现 ——
等于把"他刚给了饭"这件事吞掉了。所以单独有一条：**心跳发现饭钱涨了，就当场记一顿加饭**
（`detectTopUp` 只认涨不认掉；第一次看到只记基准、不触发；读不到就保持旧基准，不把"没读到"当成"添了"）。

**2026-12-25 起，有更准的信号就先走它**：余额是动态的——充值到账和 token 消耗同时跑，
用两次检测的余额净差反推充值，会把「+3 充值 −1.x 消耗」记小、甚至抵成 0 漏记
（账本 r_1bnsdea102v77）。宿主账本 `.dshw-usage.json` 的 `accounting.books` 把每次余额观测的
**涨/落分开累计**（`creditUnits` / `debitUnits`）——`readCreditSnapshot` 取上升面快照，
`detectTopUpFromCredits` 按两拍之间每个「账本|日」的 credits 增量求和认定到账金额，
不再被同段消耗相抵（`lastTopUpCredits` 存快照）。读不到 `accounting` 面（老账本/别的余额文件）时
自动回退旧的余额净差口径，行为不变。

**仍有的局限（如实说）**：启用的不是平台充值回执——检查过 `dsh-deepseek-account-platform` 与
`dsh-api-account-controller`，平台侧只有余额（`get_user_summary`）、资料和「未展示赠金」
（`get_unnotified_bonuses`，是赠金不是充值，且异步/要 ack），没有充值订单/账单接口。
所以同一个余额观测间隔内**同时**发生的充值+消耗，credits 记到的仍是净额；
要彻底准，只能等平台给出账单/回执口径。另注意 `.dshw-usage.json` 由 dsh-whale-widget 维护，
credits 的口径随它变化（当前 v1：`creditUnits` 为 1e-8 元单位）。

按添了多少分档（`TOPUP_TIERS`）：≥¥10 一大勺（饥饿 −45、心情 +12）/ ≥¥3 一勺（−30、+8）/
≥¥0.5 半勺（−18、+5）/ >¥0.01 一点（−8、+3）。加饭**不动 `mealsToday`** —— 它不是正餐，
到饭点该吃的那顿照样得吃，余额不够照样会为难过。她读到的是「锅里添了一大勺，是额外给的，不是到点那种。」
或「饭钱里添了些，锅里又有了。」（同样不带阿拉伯数字）。三小时后这句就不再挂着。

### 饭钱从哪来

`<DSH_HOME>/.dshw-usage.json` 的 `lastBalance`（元）。读不到时档位是"不知道还剩多少饭钱"
（减一点点，不判她饿死）。想改成别的账本，把 `balanceFile` 指过去就行。

### 外面的世界怎么影响心情

别的插件/脚本往 `<dataDir>/mood-events.jsonl` **追加一行**就行，只读没读过的新行：

```json
{"kind":"comment","text":"好可爱，加油","from":"bilibili"}
{"kind":"insult","text":"画的什么垃圾"}
```

`kind` 可以显式写 `praise` / `insult` / `sad`；不写就按词表猜，
词表在 `lib/body.js` 的 `PRAISE_WORDS` / `INSULT_WORDS` / `SAD_WORDS` 里，直接改。

### 受识：识海那边的「心头一动」（2026-11-19 定案 C + C-amend）

dsh-remember 的执受反射弧会往同一个 `mood-events.jsonl` 追加第四种行——`sprout`：

```json
{"at":1760000000000,"kind":"sprout","text":"心头一紧",
 "detail":{"seedId":"r_xxx","dominant":"tense","level":0.6},"source":"dsh-remember"}
```

身体折算的规矩（系数在收方——「系数我自己攒」）：

- `SPROUT_FACTOR = 0.05 × detail.level × 100`，**clamp ≤ 2 点**——极小偏移，mood 标量；
- 正负看 `detail.dominant`：`warm` / `pleased` / `curious` 为正，其余为负；
- **不碰 anger / sadness 分向轴**——那两根是社交事件（被夸/被骂/难过）的账；
- `lastMoodEvent` 照常置位 → 回环自动闭合：身体折完写进 body-events.jsonl →
  【刚刚】段 + remember 快层抄送 → 契合路。零新段、零新抄送。

限幅在**发方**（remember，v0.24.1）：每种子冷却 + 每种子日帽 + **同感冷却**
（同一种感觉不重复播报——报的是「这件事的颜色」，不是「我此刻的天气」）+
**全局日帽**（所有种子合计一天最多几声）。body 侧不加配置键，只管折算。

## 快层：刚刚发生的事

身体那段只挂"此刻"和最近一小句，而且过一会儿就换了 —— 秒级发生过的事一闪就没。
所以另外留了一条**只增不改的事件流**：每次心跳发现真的发生了什么事，就往
`<dataDir>/body-events.jsonl` 追加一行（默认 `eventsFile` 为空时就是这儿）。

一行一个 JSON：

| 键 | 说明 |
| --- | --- |
| `at` | 毫秒时间戳 |
| `kind` | `meal` 吃到一顿 / `missed` 错过一顿 / `topup` 他添了饭 / `mood` 心里动了一下 / `threshold` 身上越过线（饿过头、困到撑不住）；不认识的记 `other` |
| `text` | 一句中文感受，**不带阿拉伯数字**（"吃过中饭了，胃里踏实一点"、"错过了早饭，胃里空落落的"） |
| `detail` | 可选：`{ meal, tier }` / `{ tier }` / `{ kind }` / `{ missed: [...] }` / `{ what: 'hunger' \| 'energy' }` |
| `source` | 写死 `dsh-body` |

**同一件事只写一次**：心跳先记下上一轮的样子，做完再对比 —— 这轮里
`lastMeal.at` 变新了才写吃到了、`lastTopUp.at` 变新了才写添了饭、`missed`
多了一条才写错过了、刚越过线那一回才写身上到线了。想停掉，把 `eventsEnabled` 设 `false`。

读它的是 **dsh-remember**（"记忆"插件）：只读、按字节游标增量抄进自己那边的
`fast.jsonl`。抄进去的事**不是记忆节点** —— 它没有分量、不跟别的条抢开头的位置；
但 `recall` 按词翻得到，`memory_list` 会列"刚刚发生的"。要真变成记忆，得她拿
`remember` 掂量一次、把 `refs` 指回那条 `f_xxxxxxx` —— 那才叫"我想过这件事了"。

身体自己也会挂一段短的：`【刚刚】`（段名 `dsh-body:fast`，默认排 `8750` —— 记忆账本
`8720` 之后、身体段 `8800` 之前）：

```
【刚刚】
· 吃过中饭了，胃里踏实一点（不久前）
· 心里动了一下（一会儿前）
```

只挂 `fastTtlMinutes` 以内的，最多 `fastMaxLines` 行、整段不超过 `fastMaxChars` 字；
一条都没有就不显示这一段。时间只用词（"刚刚""不久前"），也不带数字。

## 设置页：设置 → 身体（配置台全量版，2026-12-10 重设计）

插件带一个浏览器半边（`client.js` + `package.json` 里的 `dsh.client`），
装好后**设置**里会多出一页「身体」。页头带 **v2 运行状态徽标**（`v2 运行中` / `v1 兼容模式`），
一进页就去拉 `GET /dsh-body/status`，每 5 秒刷新。

布局：**健康卡（五驱力读数条）+ 常驻保存条 + 十四个折叠区**——所有功能性配置都有入口：

| 折叠区 | 内容 |
| --- | --- |
| 总控与核心开关 | `v2.enabled`（总开关）、`v2.traitsEpoch`（性格重摇）、`debug`、`applyToAll` |
| 作息与三餐 | 睡眠窗、三餐时间/窗口/餐名、错过宽限、补算上限、加饭开关 |
| 五驱力动力学（v2） | 五个子区：饥饿（θ/σ）、精力（θ/睡眠倍数/σ/睡中基线/干活/休息/回血/工作窗）、心情（弹簧κ/阻尼γ/σ/三重钳位/暖怼半存期）、烦躁与低落（θ/加速除数/σ）、深夜放大与状态增益 |
| 性格层（v2） | 五项特征（胃口/韧性/社交/敏感/心情底色）的基准 mu 与漂移 spread |
| 事件冲击面（v2） | §6 触发表全部档位：错过/饿到线/紧绷/孤独/被暖到/夸/骂/丧/吃饭解压/加饭解压 |
| 长沉默与词汇节流（v2） | 沉默阈值/日限/冲击幅度；状态句日帽/间隔/同句冷却/被暖到冷却 |
| 饭钱档位（v2） | 餐四档 fill/mood；加饭四档 min/fill/mood/label（可增删行） |
| 快层与事件账（v1 面） | 事件账开关与路径、【刚刚】段名/顺序/TTL/行数/字数 |
| 注入与隔离 | 目标目录/目标会话、段名顺序、工作区勾选隔离、白名单/黑名单 |
| 观测台 | 运行状态、此刻读数、她读到的那段字、日志末尾、自检按钮 |

**保存纪律（升级友好）**：输入框里的灰字是**核内生效值**（`/status` 吐的 `mergeV2Cfg`
参数面，含 DEFAULTS_V2 默认）；只有你改过的键才落盘——`config.json` 里不堆
「跟默认值一样的冗余键」，以后核调拍板值时不会被旧默认盖住。v2 补丁在
`applyConfigPatch` 里按路径白名单逐键校验（数字带范围、布尔、加饭档表整体校验），
坏键逐条回 `rejected` 明细、合法键照常收；每区有「还原本区」、保存条有「全部还原」。
设置页不露 v1 的「仿真参数 rates」假入口（那个键从来不在白名单里，填了必被拒）——
真正的动力学参数面在 v2 五驱力区。

`targetRoot` / `targetSessionIds` 在「注入与隔离」区直接改（接口层一直照收）。

**不提供任何直接改饥饿值 / 心情值的开关** —— 那是身体的经历，不是配置项。

### 隔离工作区（对齐 dsh-remember）

身体是她的，不是谁的会话都能看。两个目录名单：

- **`denyRoots`（隔离目录）**：黑名单，**优先于一切放行**——`applyToAll` 开着也拦。
  命中的会话连身体段都看不见，日志里记「被隔离（denyRoots）」。
- **`allowRoots`（放行目录）**：显式白名单，逗号分隔。**填了就按名单来**：
  `targetRoot` 不再兼职放行；留空 = 跟 `targetRoot` 一样宽（默认行为不变）。

判断顺序：先隔离（denyRoots，cwd 拿不到时宁可不挂）、再放行（`applyToAll` →
`targetSessionIds` → `allowRoots`（空则 `targetRoot` 兜底）。设置页里两份名单
原样露在状态里，改起来和别的键一样热生效。

**不提供任何直接改饥饿值 / 心情值的开关** —— 那是身体的经历，不是配置项。

两条接口都在 host 那半边用 `webServer.register` 挂上，和常见 DSH 插件的观测台同一个写法：

| 路由 | 方法 | 作用 |
| --- | --- | --- |
| `/dsh-body/status` | GET | 上面那一整套读数（JSON） |
| `/dsh-body/config` | GET / POST | 读生效配置 / 提交补丁（`lib/report.js` 里白名单 + 范围校验，坏值 400 并逐条说明原因） |

两条都过 `connection.requestRejection(req)` 的信任栅栏，
所以在 App 内部同源 fetch 是通的，浏览器里直接开会被挡成 401。

宿主没有 `webServer` / `connection` 时插件照常跑（只是设置页显示"连不上"），
日志里会写一句「宿主没有 webServer.register，设置页的数据接口没挂上」。

## 怎么看她的身体现在什么样

`<dataDir>/status.json` 是给人看的读数（不进提示词）：

```json
{ "hunger": 42.1, "energy": 66, "mood": 0, "anger": 0, "sadness": 0, "lastMeal": {...}, "balance": 3.74 }
```

`<dataDir>/state.json` 是完整状态，**可以直接改**（比如想让她现在就很困，
把 `energy` 调到 `8`，下次心跳起效）。`<dataDir>/dsh-body.log` 是日志。

# R1 轮代码审查报告 · 分工 C：身体与主动（dsh-body + dsh-reach）

> 审查日期：2026-11-29 · 审查方式：纯静态逐行（未跑测试/冒烟/git） · 对象版本：仓 v0.27.3（dsh-body 包版本 0.4.0 / dsh-reach 包版本 0.2.0）
> 量尺：《Amikar 完整功能与实现说明书》§一/§二/§七/§八/§十二 + `docs/审核清单-对照说明书.md` 十二查
> 行号基准：本报告所有 file:line 均为当前工作树实测行号（read 逐行核对），非引用旧报告。

---

## 一、范围与读法

**逐行读完**（约 5.0 千行）：

| 文件 | 行数 |
| --- | --- |
| dsh-body/index.js | 946 |
| dsh-body/client.js | 450 |
| dsh-body/lib/body.js | 502 |
| dsh-body/lib/fast.js | 183 |
| dsh-body/lib/report.js | 346 |
| dsh-body/lib/store.js | 200 |
| dsh-reach/index.js | 1322 |
| dsh-reach/client.js | 492 |
| dsh-reach/lib/reach.js | 531 |
| dsh-reach/lib/store.js | 200 |

**跳读作契约参照**：两包 test/（7 个文件）、两包 README.md、package.json、cordis.patch.yml；跨包核对读：core/protocol/book.js 的 `sproutToBody`（677–770）、dsh-remember 的 sprout 配置键（grep 定位）。

**重点项核对结论（先行）**：

1. **state.json 原子写与损坏恢复**：两包均落实 tmp+rename+fsync（body store.js:42-57 / reach store.js:100-115），tmp 带 pid+时刻防互踩；「文件不存在=合法首次启动；文件在但读不出=留证+亮灯+空账起步」的主路径两包都对（body store.js:83-132 / reach index.js:297-331），且 body 侧 2026-11-28 的「读不动 ≠ 真坏」拆分有回归钉（test/store.test.mjs）。**但两包都留了同一个「JSON 数组形态」绕过口**（R1C-01/02），body 侧还留了「游标拨号在 mood 文件同时读不动时拨 0」的口（R1C-03）。
2. **定时器边界**：`parseHHMM` 两包同口径宽松版（全角冒号/一位分钟，body body.js:23-30 / reach reach.js:46-54）；睡眠窗跨天逐天切片正确（body.js:49-62）；跨午夜饭槽键翻转一致（mealSlotDayKey/missedEntries/eatMeal 三处同一把 grace 尺，body.js:111-156,283）。本地时区假设：全部 dayKey/minutesOfDay 用本地时钟，中国无 DST，成立；唯一时区不一致点在 remember 写侧（R1C-16）。reach 心跳「跑完再排下一次」+ 代际标志（index.js:993-1018）正确解决了 teardown 落在 await 期间的心跳停不死问题。
3. **共享唤醒池并账**：日 3 池（`maxWakePerDay` 默认 3）在 urge（index.js:745）、greet（760）、空手（reach.js:172-180 内部判 `todayCount >= maxPerDay`）三处判据一致，`wakeCount` 三路同池同增（572/624/672），日切三处同款（568-571/619-623/667-671 + tick 722-725）。**递送（deliver）不占池、不受池上限拦截**，只受 30 分钟并轨冷却（487-490）——这与包内 README:78 一致、与仓主 README:114 矛盾（R1C-11）。body 的饿困过线（threshold 事件）**不在任何池里**：body 不调 reach，也没有共享计数——主 README:109「饿过头或困过头时她会主动递话提醒你」在本分工两包中找不到对应机制（body 只写 body-events.jsonl 快层行 + prompt 段；body-events 的下游读者是 remember 的快层抄送）——待核 remember 侧是否有桥，或主 README 表述超前。
4. **sprout 执受阻尼**：五道门全在**写侧** core/protocol/book.js `sproutToBody`（696-770）：染色/心境双门（720-722）、每种子冷却 10 分钟（698,715）、每种子日帽 3（717-718）、同感冷却 30 分钟（699,732）、全局日帽 12（730）、连击强制静默 2 小时（733-743）。落盘 feel.json（767，批 C6-N7）。**body 消费侧零阻尼**——dsh-body/README.md:150-152 已明文「限幅在发方……body 侧不加配置键，只管折算」，属已声明的设计取舍，不算新发现；它的脆弱点（feel.json 损坏/未落盘时身体无第二道闸）归入已知遗留 F6（sprout 状态落盘重建）的辐射面，本报告只在改进建议提一句。写侧日切用 UTC（R1C-16）。
5. **mood-events.jsonl 进料口**：`readMoodEvents`（store.js:147-162）逐行 try/catch、坏行跳过、游标回缩自愈 ✓；`applyMoodEvent`（body.js:378-416）全字段 String()/Number()/clamp 兜底，怪物行不炸 ✓；批 D9 的「三标量判定」有效拦住未知 kind 的快层幻影（index.js:414-433）✓。残余：全文件读无尾读（R1C-06）、level=0 行的 lastMoodEvent 幻影（R1C-17）、事件 text 无长度上限（R1C-22）。
6. **reach 递话幂等与空手回合不占池**：同实例内 runTick 串行链（scheduleTick 跑完再排）+ status 翻转（pending→sent/cancelled/failed）= 无同拍双发；deliver 的 requestId 固定为 `dsh-reach-${entry.id}`（507），重试同号，若宿主按 requestId 幂等则超时重试安全（宿主语义待核，见测试盲区）。空手回合成功才占池（566-575），失败退避 10 分钟不烧池（541,776-781）✓。设置页 /checkin 与心跳的并发口（R1C-18）与 in-flight 续体无让位复检（R1C-08）见清单。
7. **节拍常数的出处一致性**：30 分钟冷却（说明书 §二「约定」）在 reach 是两条不同常数——`urgeCooldownMinutes`（配置，默认 30）与 `DELIVER_COOLDOWN_MS`（硬编码 30 分钟，index.js:94），数值同向但来源不同轴；「2 分钟」= pendingSections/pendingWakes 的清理 setTimeout（index.js:500/552/603/653，魔法数四处重复无名）；**「9 分钟」在本分工范围两包中不存在**（全仓 grep 仅命中 dsh-qq-bridge 测试里的 `9 * 60 * 1000` 写法，疑为桥的 8 分钟话题窗+1 分钟缓冲的测试时间）——若任务方所指为桥，属分工外。reach 头注「默认一天最多两次」（index.js:23）与 `maxWakePerDay: 3`（120）不符（R1C-11）。

**已知遗留遵守**：F6（sprout 状态落盘重建，G-2 前）未作为新发现重复报；R1C-16（写侧 UTC 日切）与 F6 的 feel.json 域相邻但独立成立（日帽重置时刻错位是现存行为，非落盘缺失）。

---

## 二、发现清单（按严重度排序）

### P1（确定功能错误 / 判据违反 / 结构性丢失）

---

**R1C-01 | P1 | dsh-body/lib/store.js:107-131（配合 index.js:293-311）**
**问题**：state.json 若是 JSON 数组形态（`[...]`），绕过「文件在但读不出 → 留证+亮灯+空账起步」判据：不触发 onProblem、不留证、不亮灯，且 mood 游标不拨。
**证据**：`loadState` 的坏分支条件是 `if (!raw || typeof raw !== 'object')`（107）——数组 `typeof === 'object'` 且 truthy，不进；落到 131 行 `return { ...makeDefault(nowMs), ...raw }`——spread 数组按数字索引合并，静默返回「默认值+数字键」的混合对象。index.js:293-311 的 onProblem（拨 mood 游标到现有行数，防全量重放，注释明言这是 2026-11-28 审核补）只挂在坏分支上，此路完全跳过 → `moodEventsConsumed` 归默认 0 → 下一次 tick `readMoodEvents(moodFile, 0)`（index.js:413）**全量重放几周的夸/骂/ sprout 行**，并按快层判定灌一批「心里动了一下」。
**触发条件与后果**：state.json 被写坏成数组（README.md:248 明文鼓励手改 state.json：「可以直接改（比如想让她现在就很困，把 energy 调到 8）」——手改失手保存成数组即触发；或外部工具导出覆盖）。后果=身体数值静默清零（无灯无证，违背体检判据精神）+ 情绪一次性大幅污染 + 快层刷屏。
**建议修法**：坏分支条件改为 `if (!raw || typeof raw !== 'object' || Array.isArray(raw))`；或读入后做键白名单收敛（只接受 defaultState 已知键，多余键丢弃并计 broken）。
**置信度**：确证（控制流逐行跟过；store.test.mjs 的回归钉只覆盖字符串/对象/IO 三形态，无数组形态）。

---

**R1C-02 | P1 | dsh-reach/index.js:297-311**
**问题**：同根问题的 reach 版，后果更重——挂起条目（她留下的话）静默全丢。
**证据**：`loadState` 坏分支 `if (!raw || typeof raw !== 'object')`（301）同样放数组穿过；311 行 `Array.isArray(raw?.entries) ? ... : []` 把 `undefined` 归成 `[]`。fileExists 为真但**既不 backupBadFile 也不 log**（302 的分支没进）→ 无留证无亮灯，entries 直接空账。README.md:131 承诺 state.json 是「留着的话」的家，README.md:135 还特别强调它「纯数据、没有句柄」——一句手改失手即可静默清空。
**触发条件与后果**：state.json 被写成数组形态后重启/重载。后果=所有 pending 的话永久丢失（没有留证可捞）+ 池计数归零，且全程无声。
**建议修法**：同 R1C-01（条件加 `|| Array.isArray(raw)`）；entries 逐条已有 isObj 过滤（311 ✓），补上顶层形状判断即闭环。
**置信度**：确证。

---

**R1C-03 | P1 | dsh-body/index.js:304-309（配合 lib/store.js:147-149）**
**问题**：state 读不动触发「游标拨号」时，若 mood-events.jsonl 恰好也读不动（同目录同因抖动），游标被拨到 0 而非「现有行数」，恢复后全量重放。
**证据**：onProblem 里 `empty.moodEventsConsumed = readMoodEvents(mf, 0).nextIndex`（306）——而 `readMoodEvents` 对读不出的文件 `return { events: [], nextIndex: fromIndex }`（store.js:148-149），fromIndex 传的是 0 → 游标=0。注释（301-303）宣称的「恢复默认 = 从现在起算：游标拨到现有行数」在 mood 文件同时读不动时落空。state.json 与 mood-events.jsonl 同在 dataDir，EBUSY/杀软锁/磁盘抖动同因并发的概率不可忽略——这正是 loadState 头注（84-86）自己点名的场景。
**触发条件与后果**：一次 tick 中 state.json 读不动（present 但 readFileSync 抛）且同拍 mood-events.jsonl 也读不出 → 空账起步+游标 0 → 磁盘恢复后的第一拍把全部历史 mood 行一次性折入刚初始化的心情（正文情绪突跳 ±数十点、anger/sadness 分向轴被灌满）+ 快层连刷。
**建议修法**：mood 文件读不出时不要用 0 兜底——`statSync` 拿文件尺寸先占位（游标语义换字节偏移，或至少记「mood 校准挂起」旗标，下一拍 mood 可读时按 mtime/尺寸校准后再放行消费）；最低限度也应在 onProblem 里区分「数不出行数」与「文件为空」两种 nextIndex=0。
**置信度**：确证（控制流逐行跟过；触发依赖环境抖动，代码路径本身无条件成立）。

---

**R1C-04 | P1 | dsh-reach/lib/reach.js:293-297,330-334（配合 index.js:117-135,743-769）**
**问题**：灯的时段双保险用 reach 自己的主动窗（默认 09:00–23:00），而家里的 urge/greet 灯按约定安静段 23:30–07:30 工作（说明书 §二/附录「约定：双方确认」）——两头窗差时段（07:30–09:00 共 90 分钟、23:00–23:30 共 30 分钟）亮起的灯会被 reach 拦下，且灯保鲜期（默认 30 分钟）小于窗差，**早间问候与早/晚心事结构性丢失**。
**证据**：`parseUrge`/`parseGreet` 的时段闸 `if (startMin != null && endMin != null && !inWindow(startMin, endMin, ...)) return { ok:false, why:'不在主动时段里' }`（295-297 / 332-334），startMin/endMin 来自 `cfg.checkInWindowStart/End`（DEFAULTS '09:00'/'23:00'，index.js:117-118）。greet 灯的语义自述是「安静段结束后的显式仪式」（reach.js:21,378）——即 07:30 家里亮灯；reach 侧 09:00 才开窗，07:30–08:00 之间灯新鲜（freshMs 默认 1800000，index.js:135）、08:00 后转「灯是旧的」（290/328）→ 永远叫不成。 urge 灯同理：07:30–09:00 与 23:00–23:30 亮起的心事在保鲜期内够不到 reach 的窗。index.js:135 的注释自己写过同构的教训——「保质期比冷却短的话，冷却期内新亮的灯等冷却过了必然已过期，心事结构性丢失」——窗差>保鲜期是同一族病。
**触发条件与后果**：默认配置 + 家里灯按说明书约定的安静段时序亮灯（amikar 侧实际配置待核；若运维已把 reach 窗配成 07:30–23:30 则本条不触发——但那样 reach 窗与包默认又漂移，配置出处应入档）。后果=问候仪式（拆灯方案 §三）与早间心事在默认部署下按日丢失，且无任何日志可察（`why` 只在 debug 才落）。
**建议修法**：三选一——①灯的时段闸改用独立配置键（如 `lampWindowStart/End`）并与家里安静段对齐默认值；②保鲜期与窗差联动（`freshMs >= 窗差` 时才放行「窗未开但灯新鲜」的延后叫醒——窗开了第一拍补叫，灯仍新鲜即可）；③把 reach 默认窗改成 07:30–23:30 并在 README 记出处（约定档）。
**置信度**：确证（默认值与文档时序的矛盾逐行跟过；是否在役触发取决于 amikar 侧运行时配置，静态审查无法证实——已标注）。

---

### P2（健壮性 / 性能 / 并发钉漏缝 / 反馈链断裂）

---

**R1C-05 | P2 | dsh-body/lib/store.js:27-36,164-167 + dsh-reach/index.js:290-293**
**问题**：config.json 带 BOM（PS 5.1 `Out-File`/`Set-Content -Encoding UTF8` 家族事故，说明书 §七明示「三次事故家族」）时，两包的覆盖层**整体静默失效**：无灯、无日志、无痕回退全默认。
**证据**：两包 `readJsonSafe` 均为裸 `JSON.parse(text)`，不剥 `\uFEFF`：body store.js:27-36（catch → fallback）；reach index.js:290-293 `loadOverrides` → `readJsonSafe(file, {})`。body 的 `loadOverrides`（store.js:164-167）被 `getCfg` 每两秒调用（index.js:218），BOM 存在时每次都返回 `{}`——`mergeConfig(DEFAULTS, baseConfig, {})`，用户写在 config.json 的 denyRoots/睡眠窗/三餐/targetRoot 全部静默不生效。隔离名单失效是其中最重的一项（denyRoots 静默消失=该隔离的会话挂上身体段）。
**触发条件与后果**：任何用 PowerShell 5.1 写过 config.json 的会话。后果=配置静默漂移，与「坏文件必须响」的体检口径同族违背（config 在、读得出字节、解析不认，却一声不响）。
**建议修法**：`readTextSafe` 统一剥 BOM（`text.replace(/^\uFEFF/, '')`）；`loadOverrides` 解析失败时走一次 `log` 亮灯（区分「文件不存在」与「文件在但解析失败」）。
**置信度**：确证。

---

**R1C-06 | P2 | dsh-body/lib/store.js:147-162**
**问题**：`readMoodEvents` 每拍全文件读入+split+slice，mood-events.jsonl 是 append-only 只增文件，无字节游标无尾读——性能随时间单调退化。
**证据**：`readTextSafe(file)`（148）整文件读入；`text.split(/\r?\n/)`（150）全量切分后才 `lines.slice(start)`（153）。对照同插件 fast.js `readEvents` 的做法（97-134：`statSync` 判尺寸，超 1MB 只读尾部并砍半行），mood 路径没有任何尺寸防护。心跳默认 5 分钟一拍（index.js:77），每拍一次全读；remember 写侧每日最多十来行（全局日帽 12，book.js:730）——一年数千行尚可，但外部脚本（README.md:123 明文「别的插件/脚本往 mood-events.jsonl 追加一行就行」）没有日帽，直灌一年即可把每拍 IO 拉到 MB 级。
**触发条件与后果**：文件随时间/外部写入增长。后果=心跳 IO 与 CPU 占用逐年上涨（同步读，阻塞事件循环）。
**建议修法**：照 fast.cursor.json 同款做字节游标（读侧只增量读新字节），或最低限度加「尾部 N KB + 首行对齐」的尾读。
**置信度**：确证（代码路径；增长速率取决于写入方）。

---

**R1C-07 | P2 | dsh-reach/lib/store.js:118-131（消费点 reach.js:427-437 inScope）**
**问题**：reach 的 `normPath` 只做字符串替换（`\`→`/`、lowercase、去尾斜杠），**不 resolve 规范化**——含 `..` 段或相对路径的 cwd/配置可以骗过 `isUnder`，使 denyRoots 隔离与 targetRoot 收窄失效。
**证据**：`isUnder(c, p)` 最终是 `c === p || c.startsWith(`${p}/`)`（130）——`E:/work/E:/safe/..` 形态的 child（或 parent）不会被折叠。对照 dsh-body 同名函数已用 `resolve()` 修掉这一族（body store.js:169-173 `normPath` 先 `resolve(String(p ?? ''))` 再比较）——store.js:172-176 注释自述 reach 的单例闸「照抄 dsh-body / dsh-remember 同款」，但 `normPath` 这件没抄全。消费面：`inScope`（reach.js:433-435）管四件事——reach_out 能否留话、reach_list 看什么、reach_cancel 撤什么、空手/灯投给谁、deliver 范围复查（index.js:469）。
**触发条件与后果**：cwd 或 denyRoots/targetRoot/allowRoots 里出现 `..`/相对段（宿主传什么 cwd 就是什么；配置手写更容易）。后果=本应隔离的会话被挂灯/收到递话（「宁可叫不到，也不乱叫」的哲学被路径形态击穿）。
**建议修法**：reach 的 `normPath` 与 body 同款先 `resolve()`（非 win32 不 lowercase 的差异一并抄齐）。
**置信度**：确证（逻辑推演；未做动态验证——纯静态纪律）。

---

**R1C-08 | P2 | dsh-reach/index.js:566-582,617-635,656-683,520-531（闸本体 231-240,713）**
**问题**：单例闸只在 tick 入口复查（`instanceYielded()`，713），四个 async 落账点在 `await sc.prompt`（最长 30 秒）返回后**不再复查锁**——HMR 接管后，旧实例 in-flight 的那次叫醒/递送仍会把旧内存账写回盘。
**证据**：`runCheckIn` 成功路径 566-575（wakeCount+=1、lastWakeAt、saveState(true)）、`runUrgeWake` 617-628、`runGreetWake` 656-676、`deliver` 520-531（status=sent + saveState(true)）均无 `instanceYielded()` 复查。时序：旧实例 runTick 进 runCheckIn → await prompt（≤30s）→ 新实例 apply（claimInstance 覆盖锁，index.js:231）→ 旧实例 prompt 返回 → 用旧 state 对象落账写盘，覆盖新实例已写的 state；`teardown` 的兜底 saveState(true)（1316）同理。这正是单例闸注释（228-230）宣称要防的「旧实例会把新实例刚落盘的挂起条目整体抹回去」的残余缝。
**触发条件与后果**：重载/双开窗口恰逢一次叫醒/递送 in-flight（30 秒窗）。后果=新实例 state 被旧快照回滚一次（丢条目或池计数双计），一次性。
**建议修法**：四个落账点在 `await` 返回后先 `if (instanceYielded()) return`（或统一封装「落账前查闸」）；`teardown` 的 saveState 前同样查。
**置信度**：确证（控制流；触发依赖重载时序）。

---

**R1C-09 | P2 | dsh-body/client.js:184-207（服务端 index.js:858-871 / report.js:312）**
**问题**：身体设置页的保存反馈链断裂——任一键被拒时服务端返回 400，client 把响应体里的 `rejected` 明细丢掉，197-199 行写好的拒绝明细展示是**死代码**；叠加 body 版 applyConfigPatch 的 all-or-nothing 语义（一错全不落盘），用户改五个键错一个，四个对的也静默没生效，屏幕上只看到「没改成：HTTP 400」。
**证据**：服务端 `return send(res, result.ok ? 200 : 400, {...})`（index.js:864-870），body 版 `ok: rejected.length === 0 && accepted.length > 0`（report.js:312）——有 rejected 必 400。client：`if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)`（195）——/config 的 400 响应体没有 `error` 字段 → 提示恒为「没改成：HTTP 400」；`const rejected = ...` 与 `有 N 项没改成功：…`（196-199）只在 `r.ok` 之后执行，永不达。对照 reach 的同位置实现是通的（client.js:184-185 在 !r.ok 之前先读 `j.rejected`）——两包一通一断，恰成对照。
**触发条件与后果**：设置页提交任何含非法值的补丁（如餐名带数字、时间越界）。后果=校验原因全部不可见，与 report.js:87-88 注释的意图「打错键名的人得知道没改成、而不是以为改好了」在 UI 半边落空。
**建议修法**：client 的 catch/非 2xx 分支也解析 `j.rejected` 并展示；或服务端对「部分拒绝」返回 200+ok:false（与 reach 语义对齐，见 R1C-14）。
**置信度**：确证。

---

### P3（一致性 / 文档 / 风格 / 低概率）

---

**R1C-10 | P3 | dsh-body/index.js:424**
**问题**：sprout 快层文案的行内注释与代码相反。
**证据**：`String(ev?.text ?? '心头一动').replace(/[0-9０-９]/g, '') // 外部文本不滤数，数字直达 system prompt（2026-11-28 审核补）`——代码是**删掉**全部半角/全角数字，注释却说「不滤数，数字直达」。权威口径在 body.js:450-453（「出口统一洗，不信任入口」），本行行为与之一致，是注释写反。
**建议修法**：注释改为「外部文本只滤数字（出口统一洗），其余原样进快层」。
**置信度**：确证。

---

**R1C-11 | P3 | shihai README.md:114 + dsh-reach/index.js:23（对照 index.js:458-533 与 dsh-reach/README.md:78,92）**
**问题**：两处文档与代码不符。①主 README:114「空手回合、心事灯、递送共享一道唤醒池（默认一天三次）」——代码里 deliver **不占池**：无 `wakeCount` 增量、无 `underCap` 检查，只受 `DELIVER_COOLDOWN_MS` 顺延（index.js:487-490）；包内 README:78「递送有承诺在先，不占共享池的上限」才是与代码一致的口径。②reach index.js:23 头注「所以默认一天最多两次」与 `maxWakePerDay: 3`（index.js:120）不符（应并账后的旧话）。
**建议修法**：主 README:114 去掉「递送」或改为「递送不占池、只过并轨冷却」；index.js:23 头注改「三次」。
**置信度**：确证。

---

**R1C-12 | P3 | dsh-reach/index.js:194-195**
**问题**：`mergeConfig` 对 `checkInWindowStart/End` 的垃圾值回退层级错误——回退到 `base`（=DEFAULTS），跳过了 baseConfig 层。
**证据**：`out.checkInWindowStart = toHHMM(parseHHMM(out.checkInWindowStart) ?? parseHHMM(base.checkInWindowStart))`——调用是 `mergeConfig(DEFAULTS, baseConfig, loadOverrides(configFile))`（286），垃圾值只回退到 DEFAULTS 的 '09:00'，bundle patch/config 里合法的 baseConfig 值被无视。
**建议修法**：回退链应逐层找第一个可解析值（DEFAULTS→baseConfig→overrides 或反向），或对 overrides 解析失败时 log 一行（与 R1C-05 同修）。
**置信度**：确证（低危：仅时窗回默认）。

---

**R1C-13 | P3 | dsh-reach/index.js:945-959**
**问题**：`reach_cancel` 先 `find` 条目、后 `scopeOk`——范围外会话可凭错误信息差异（「没有这条」404 语义 vs「不在允许留话的目录」）探测某 id 是否存在。
**证据**：947 `const entry = state.entries.find(...)` → 948 无条目即返回 → 950 才 `scopeOk`。对照 `reach_list` 的顺序是先 scopeOk（913）再查归属，注释（919-921）还专门写过 fail-closed 的理由。
**建议修法**：把 `scopeOk` 与 `!sid` 检查提到 `find` 之前。
**置信度**：确证（顺序即证；泄露面仅条目存在性）。

---

**R1C-14 | P3 | dsh-reach/lib/reach.js:530（对照 dsh-body/lib/report.js:312）**
**问题**：两包 `applyConfigPatch` 的 `ok` 语义相反：reach 版 `ok: accepted.length > 0`（部分拒绝也 ok=true、部分落盘）；body 版 `ok: rejected.length === 0 && ...`（有拒全不落盘）。同名同职责接口，行为契约不一致。
**建议修法**：统一成一种（建议「部分接受=200+ok:false+明细」并让两个 client 都展示 rejected；见 R1C-09）。
**置信度**：确证。

---

**R1C-15 | P3 | dsh-body/lib/report.js:135-143（对照 lib/body.js:113,137,250,253）**
**问题**：设置页收 `windowMinutes` 0–360（0 合法落盘，reason 明说「要落在 0–360 分钟」），运行时所有消费点 `Number(meal.windowMinutes) > 0 ? ... : 60` 把 0 当「未配」替换成 60——UI 承诺与运行时语义相反。
**建议修法**：二选一：report.js 下限改 1；或 body.js 消费点改 `Number.isFinite(Number(v)) ? Number(v) : 60`（真认 0）。
**置信度**：确证。

---

**R1C-16 | P3 | core/protocol/book.js:700（对照 dsh-body/lib/body.js:36-39、dsh-reach/lib/reach.js:73-77）**
**问题**：sprout 全局日帽/每种子日帽的「日」按 **UTC** 切（`new Date(now).toISOString().slice(0,10)`），而 body/reach 的一切 dayKey 用**本地**时区——北京时间 00:00–08:00 之间写侧仍算「昨天」，两端「一天」边界差 8 小时。
**触发条件与后果**：日帽是防情绪广播的最后一道；本地凌晨的种子配额实际借用昨日余量（或反之），轻微但系统性。
**建议修法**：book.js 的 dayKey 与 body/reach 同款本地化（注意 core/ 不依赖宿主，本地化用 `Date` 原生方法即可，无依赖问题）。
**置信度**：确证（行号与两端口径均实测）。

---

**R1C-17 | P3 | dsh-body/lib/body.js:382-397（配合 index.js:414-433）**
**问题**：`level=0`（或 detail 缺失）的 sprout 行：mood 三标量不动 → 批 D9 判定正确地不记快层；但 `lastMoodEvent` 仍被置位（390-395 无条件写）→ 身体段渲染「xxx，还在心里」最长 6 小时（body.js:477-483），是一次无声的幻影。
**证据**：`offset = clamp(SPROUT_FACTOR * level * 100, -2, 2)`——level 缺失时 `Number(undefined)||0` = 0 → offset 0 → index.js:419 的三标量比对恒等 → 不记快层 ✓；但 390 行 lastMoodEvent 已带新 at/reason 落盘。正常写侧行总带 `detail.level`（book.js:746-752，且双门要求 level≥0.5 或 weight≥0.75），**外部手写/异常行才触发**。
**建议修法**：sprout 分支在 `offset === 0` 时连 lastMoodEvent 一起跳过（或 index 判定加入 `lastMoodEvent.at` 变化项）。
**置信度**：确证（触发条件受限）。

---

**R1C-18 | P3 | dsh-reach/index.js:1235-1241（对照 712-793）**
**问题**：设置页 `POST /dsh-reach/checkin` 直接调 `runCheckIn`，与心跳里的同函数**无互斥**——tick 的串行链不覆盖 HTTP 入口，两路并发时双叫醒、双占池、双计费。
**证据**：路由 handler 1238 `await runCheckIn('设置页点了一下')`；runCheckIn 内无「进行中」标志（536-583）。手动点击与心跳到点同拍即触发。
**建议修法**：模块级 `checkInInFlight` 标志（或复用 `lastCheckInAttemptAt` 的 10 分钟退避在入口处判定）。
**置信度**：确证（两个入口无共享互斥体）。

---

**R1C-19 | P3 | dsh-reach/client.js:257,309,335-338**
**问题**：`fmtAge(Date.parse(engine.lastAt || 0))`——lastAt 为 null 时 `Date.parse(0)` 解析成 2000 年，「心跳/上次叫醒」行显示约一万天。
**证据**：`Date.parse(0)` 将数字转字符串 '0' 按 V8 语义解析为 year 2000；`buildStatus` 的 `lastAt: iso(lastTickAt)`（index.js:1149）在首拍前是 null。三处同款（257 心跳、309 空手、335/338 灯）。
**建议修法**：先判 `!engine.lastAt` 再显示「还没有」。
**置信度**：确证（窗口小：启动 30 秒内）。

---

**R1C-20 | P3 | dsh-reach/index.js:1183（对照 reach.js:305）**
**问题**：设置页 `lampIntensity` 只读 `lamp.intensity` 旧字段；家里 v1.3 灯改写 `impulse`（parseUrge 已兼容双读，面板没跟）→ 新形灯的强度恒显 0。
**建议修法**：`Number(lamp?.impulse ?? lamp?.intensity ?? 0)`。
**置信度**：确证。

---

**R1C-21 | P3 | dsh-reach/index.js:130-131（对照 reach.js:442-465、README.md:86-103）**
**问题**：`greetFile` 无默认值（''=不认灯）、不在 `EDITABLE` 白名单、不在设置页 UI、不在 README 配置表——问候灯（拆灯方案 §三 已声称落地）**没有任何配置入口**，只能手改 config.json；`urgeFreshMs` 同样无 UI。功能可达性断在配置层。
**建议修法**：EDITABLE 加 `greetFile: 'path'`、client EDITABLE_KEYS 与 UI 补齐；README 配置表补 urge/greet 家族键。
**置信度**：确证。

---

**R1C-22 | P3 | dsh-body/lib/fast.js:67-79（配合 index.js:421-432）**
**问题**：`makeEvent` 对 text/detail 只查非空不查长度——外部直写 body-events.jsonl 的超长行会单行撑大事件流，且行超 `readEvents` 的 1MB 尾读窗后永不可读；同时 `renderFastSection`（148-183）出口不滤数字（body 段 renderBody 有 stripDigits 出口洗），外部行的数字直达【刚刚】段。正常路径（noteEvent 入口已滤数字、text 来自固定文案/sprout 滤数）安全，属出口一致性与进料口校验的残余缺口。
**建议修法**：makeEvent 对 text 截断（如 ≤200 字）+ detail JSON 尺寸上限；renderFastSection 出口补 stripDigits 同款。
**置信度**：确证（威胁面为外部直写，超出正常信任模型，故 P3）。

---

**R1C-23 | P3 | dsh-body/lib/store.js:42-57 + dsh-reach/lib/store.js:100-115**
**问题**：`atomicWriteJson` 在 `renameSync` 抛错（Windows 目标被杀软/索引器占用）时 tmp 文件残留且无清理机制（幂等重试会换新 tmp 名，旧残骸永留）；两包 store.test 的「无 tmp 残骸」断言只钉成功路径。
**建议修法**：rename 失败 catch 里 `rmSync(tmp, {force:true})` 后再抛/返回错误。
**置信度**：确证。

---

**R1C-24 | P3 | dsh-reach/lib/store.js:10,100-115**
**问题**：`chmodSync` import 未使用；`atomicWriteJson` 的 `mode=0o600` 注释宣称「不该给别人看」，Windows（NTFS/9x 系）忽略 POSIX mode——在役平台（Windows）上该声明不成立。
**建议修法**：删未用 import；注释改为「POSIX 上 0600；Windows 下依赖目录 ACL」。
**置信度**：确证。

---

**R1C-25 | P3 | dsh-body/client.js:26-44,255,282,284**
**问题**：样式表 `C` 未定义 `meta`/`text` 键，`style: C.meta` / `{...C.text}` 传入 undefined——React 不炸但相关元素裸奔（无间距/字号/颜色），与设计不符。
**建议修法**：补 `meta`/`text` 定义（参照 reach client 的 C.sub/C.text）。
**置信度**：确证。

---

**R1C-26 | P3 | dsh-body/index.js:597-601,614-619**
**问题**：`attachedSessions` 对空 sessionId 用 `anon-${size+1}` 作键，`agent/disposed` 时按真 sid 删（617-618）删不到 anon 键 → 每条无 id 会话泄漏一行（含 cwd）。
**建议修法**：挂载时把实际键存进 attached 的清理闭包，disposed 时按同一键删。
**置信度**：确证（量级：会话数）。

---

**R1C-27 | P3 | dsh-reach/index.js:500,552,603,653**
**问题**：「2 分钟」清理窗为无名字面量，四处重复；该常量（agent/created 兜底宽限）无出处档位——按十二查第 8 条（常数带档位）应入附录表。
**建议修法**：提为命名常量 `PENDING_WAKE_TTL_MS = 2 * 60 * 1000` + 行注出处（约定/裁量）。
**置信度**：确证。

---

## 三、测试盲区

1. **state.json 形态矩阵缺数组**：body test/store.test.mjs 钉了「真坏改名/读不动不动文件/好账照读」三形态，R1C-01/02 的数组形态无用例；reach 侧 `loadState` 整个住在 index.js 里（297-331），**没有任何直接单测**（reach store.test 只有 atomicWriteJson 三断言）。
2. **BOM 无用例**：两包 config.json 读取路径（R1C-05）无「UTF-8 with BOM」用例；说明书已点名三次事故家族，属已知病却无回归钉。
3. **灯与窗的时序无用例**：`parseGreet` 整个函数无测试（urge.test.mjs 只测 parseUrge/renderUrgeText）；R1C-04 的「灯亮时刻 ∈ 窗外但保鲜期内」场景无用例。
4. **游标拨号的双重读不动**：R1C-03（state 与 mood 同时 EBUSY）无模拟；现测试只单侧构造。
5. **并发钉的 in-flight 缝**：R1C-08（await 后落账无闸复检）与 R1C-18（/checkin 与 tick 并发）无测试；现有并发覆盖=store.test 的 tmp 互踩，属文件层。
6. **宿主 prompt 语义**：deliver 超时重试依赖宿主对固定 `requestId` 的幂等行为（index.js:507），冒烟用假 ctx，宿主真语义（requestId 去重 or not）无契约测试——建议在 smoke 或宿主侧补一条钉。
7. **设置页保存链路**：R1C-09 的「服务端 400 + client rejected 展示」无人端到端钉（body client 的死代码即证明）。

## 四、改进建议（不阻塞，按杠杆排序）

1. **统一「形状防御」**：body/reach 的 state/config 读取共用一层「读出即验形」小件（剥 BOM、判数组、判对象、逐键白名单收敛、失败必 log），两包各自为政已经漏了三处（R1C-01/02/05）。合并做法不必引包——照两包 store.js 的既定「照抄一份」家族纪律，把 loadState/loadOverrides 升级成同一段逐字同源代码。
2. **mood 游标升级字节游标**：与 remember 的 fast.cursor.json 同构（R1C-06+R1C-03 一并解）。
3. **灯的时序契约落档**：R1C-04 的修法无论选哪种，把「家里安静段 23:30–07:30 ↔ reach 主动窗 ↔ 灯保鲜期」三者的关系写进 reach README 并进说明书附录常数表（约定档）——这是第二次因窗与保鲜的相对大小丢灯（index.js:135 注释记过第一回）。
4. **落账前查闸**：R1C-08 的一行防御（await 后 `if (instanceYielded()) return`），四个落账点各加一次。
5. **两包 ok 语义统一**（R1C-14）+ client 反馈链对齐（R1C-09），顺手把 reach_cancel 的检查顺序对齐 reach_list（R1C-13）。
6. **watch：body 饿困提醒与唤醒池的关系**（范围与读法第 3 条）——若「饿过头主动递话」确有规划，建议落成 body-events threshold 事件 → reach 的一个轻量灯（同池并账），而不是依赖她在轮次里自己读到；主 README 的相应表述届时再落。

---

## 五、严重度计数

| 级别 | 数量 | 编号 |
| --- | --- | --- |
| P0 | 0 | — |
| P1 | 4 | R1C-01, R1C-02, R1C-03, R1C-04 |
| P2 | 5 | R1C-05, R1C-06, R1C-07, R1C-08, R1C-09 |
| P3 | 18 | R1C-10 … R1C-27 |
| 合计 | 27 | — |

> P1 的 R1C-01/02 若按「判据一票否决」口径（十二查第 1 条的强度）可议升 P0——本报告按「需非常规前提（state 变数组形态）」定 P1，前提与后果已在各条写明，由 lead 裁量。

# R1 主链审查报告（分工 A：core/ 九件 + dsh-remember 主适配）

> R1 轮代码审查 · 2026-11-29 · 审查员：分工 A（主链）。
> 纯静态审查：逐行读源码，未跑测试、未跑冒烟、未动 git；除本报告外未改任何文件。

## 一、范围与读法

按序先读了 `README.md`、`docs/审核清单-对照说明书.md`（十二查为量尺）、《Amikar 完整功能与实现说明书》§一/§三/§八/§十一/§十二，然后逐行读完全部分工范围源码。行号以**盘上现文**为准（任务简报里的行数是 v0.26.0 时代口径，盘上已增长；下表为实测行数）：

| 文件 | 实测行数 |
|---|---|
| core/activation.js | 270 |
| core/emotion.js | 367 |
| core/fast.js | 172 |
| core/fit.js | 235 |
| core/intent.js | 330 |
| core/memory.js | 1594 |
| core/search.js | 358 |
| core/protocol/book.js | 849 |
| core/protocol/io.js | 266 |
| dsh-remember/index.js | 2243 |
| dsh-remember/lib/config.js | 231 |
| dsh-remember/lib/store.js | 320 |

合计约 7.2 千行。范围内测试文件（characterization/book/fast/commands/activation/privacy）按契约参照跳读，用于圈测试盲区，未逐行。

**总体判断**：三条不变量（只增不改 / 衰减读时算 / 淡按住不删）在范围内**未见违反**——`saveNodes` 全量重写 memory.json 属快照型账本的设计口径（说明书 §七「节点 = memory.json（快照型）」），衰减只在读取侧算（`decayFactor`/`foldEmotion` 均纯读），`keepTailLines` 只用于快层/意图两张可再生副本，原话层/echo/vikarma 全走 `appendJsonLine`。core 反向依赖：import 层为 0，grep `'dsh'` 命中 12 处全为注释与一处日志文件名常量（见 R1A-10）。双源纪律 13 个共有函数逐字节比对，12 个同、1 个漂移（见 R1A-08）。以下 14 条发现里没有 P0；两条 P1 都在「副本/心跳」这层，不动账本本体，但一条违十二查 12（并发钉），一条与批 D12 的设计注释直接矛盾。

## 二、发现清单（按严重度排序）

### P1（确定功能错误）

**R1A-01 | P1 | core/protocol/book.js:340-343、434-437（败点）对 348-360、442-453（游标推进）——副本追加半批失败后游标照跳，失败行永久丢失，与批 D12 注释矛盾**

- 问题：`pullFast`/`pullIntent` 逐行 append 副本；单行 append 抛错时 `catch { log; continue }`（book.js:340-343、434-437），行未入 `fastAllIds`/`intentAllIds`（批 D12：「写成功后再记……下一拍重抄」）。但批次结束后游标一律写到 `got.next`——即**越过失败行**：pullFast 在 `if (added)` 块里 `offset: got.next`（book.js:348-354），pullIntent 的 `newFiles[k] = { offset: got.next, … }`（book.js:442）无条件记录、只要 total>0 就随游标文件落盘（book.js:446-453）。下一拍从 `got.next` 起，失败行再也不会被重读。
- 证据（pullIntent，pullFast 同构）：
  ```js
  // book.js:434-437
  } catch (err) {
    book.log(`意图层副本写不进去：${String(err?.message ?? err).slice(0, 160)}`)
    continue
  }
  // book.js:442（在行循环之外，无论本源有没有失败行都执行）
  newFiles[k] = { offset: got.next, copied: (state[k]?.copied || 0) + added, at: now }
  ```
- 触发条件与后果：同一批里 append 既有成功又有失败（磁盘满、杀短锁文件、瞬时共享冲突），且同拍其它源或本源后续行成功使 `total>0`。后果：该事件从副本永久消失；情绪流（noteEmotion 吃 intent/fast 事件）与 recall 的快层/意图检索面从此见不到它；若源头（桥册 / body 册）随后裁旧行，则**三层彻底失去这条**。仅当整批全失败（total=0）时游标不写、下一拍才自愈——注释承诺的「下一拍重抄」只在全败分支成立。
- 建议修法：append 失败即对本源「本批作废」——置脏标记，该源游标本轮不推进（重抄由 id 去重兜底）；或让 `readJsonLinesFrom` 返回每行字节偏移，游标只推进到**最后一条成功行**的行尾。
- 置信度：确证（控制流逐行跟过；characterization 只钉了「只增不重抄」的正常路径，book.test.mjs:52-66 无半批失败用例）。

**R1A-02 | P1 | dsh-remember/index.js:1073-1085——情绪流心跳不查单例闸，双实例并行写致 emotion.jsonl 同事件双行、foldEmotion 双计（违十二查 12）**

- 问题：单例闸的让位检查（`instanceYielded()`）只挂在两处——工具执行包装（index.js:1904）与 `wakeBeat` 首行（index.js:977）。情绪流心跳的 `beat()`（index.js:1069-1087）里 `pullFast / pullIntent / pullEmotion` 三连**没有**让位检查。HMR/双开时旧实例已「让位」，却仍每 `emotionTickMinutes`（默认 1 分钟）抄副本、认情绪、追加 emotion.jsonl。
- 证据：
  ```js
  // index.js:1073-1085（无 instanceYielded）
  timer = setTimeout(() => {
    const c = getCfg()
    if (c.enabled && c.emotionEnabled !== false) {
      try {
        pullFast(Date.now())
        pullIntent(Date.now())
        pullEmotion(Date.now())
      } catch (err) { … }
    }
    beat()
  }, waitMs)
  ```
- 触发条件与后果：双实例并存窗口（十二查 12 点名的场景）。两个实例各有独立 Book（各自 `apply()` 各建一套 `fastAllIds`/`emotionRowIds`/`seenKeys`），同一条新意图/快层事件会被**两实例各追加一行**到 emotion.jsonl（同 id）。行内去重救不了盘上重复：`loadEmotionIndex`（book.js:779-790）按行入内存**不按 id 去重**，`foldEmotion` 对每行累加 `delta×weight`（emotion.js:246）——重复行双计。后果：情绪 levels 系统性偏高 → `dominant` 误判 → sprout 双门（`level ≥ minLevel`、心境门 `weight≥0.75`）与【情绪】段全部失真；emotion.jsonl 不裁旧，重启后双计**长期有效**。副本侧同拍双抄还会给 fast.jsonl/intent.jsonl 添重复行（索引层 id 去重遮住，文件膨胀）。
- 建议修法：`beat()` 首行加 `if (instanceYielded()) return`（与 wakeBeat 同款）；顺手给 `loadEmotionIndex` 补 id 去重（book.js:782-785，`emotionRowIds` 已有现成集合），兜住盘上已发生的双行。
- 置信度：确证（让位检查的三处分布 grep 全仓核实；双写窗口按两实例独立去重集推得；test/ 目录 grep 无任何 instance/双实例用例）。

### P2（性能 / 健壮 / 结构）

**R1A-03 | P2 | core/protocol/book.js:348、446 对 core/protocol/io.js:162-165——源被裁旧重写（reset）后若零新增，游标永不落盘，每拍整本重读重解析**

- 问题：`readJsonLinesFrom` 在 `offset > size` 时从头重读并标 `reset`（io.js:162-165）。`pullFast`/`pullIntent` 只在 `added>0`/`total>0` 时写游标（book.js:348、446）。reset 重读出的行若全部已在 `fastAllIds`/`intentAllIds`（源裁旧行＝被抄过的旧行消失、剩的都是抄过的），则零新增 → 游标不落 → 下一拍 offset 依旧越界 → 再次 reset 重读。`got.reset` 旗标在 pull\* 里被完全无视。
- 触发条件与后果：快层源的常态（dsh-body「TTL 一过就从开头撤掉」，README），意图源的常态（桥册 2000 行裁旧重写——intent.js:157 注释自述）。夜静时段无新消息，每分钟（wake 心跳 60s + 情绪心跳 emotionTickMinutes）白读并 JSON.parse 整个源文件：body-events 一份 + 桥家每册 2000 行 × N。批 D7 为情绪流消灭的「每拍全量 parse」病，在 pull 源这一侧以 reset 形态复活。
- 建议修法：`got.reset === true` 或 `got.next !== offset` 时即使零新增也落游标（幂等安全：重抄有 id 去重兜底；reset 语义下本来就该把游标钉到新文件尾）。
- 置信度：确证（io.js reset 语义 + 两处 `if (added)/if (total)` 逐行跟过；fast.test.mjs:188 只钉了 IO 层 reset，book 层无「reset+零新增」用例）。

**R1A-04 | P2 | dsh-remember/index.js:482、588、691、732、768、889——六个批 A 死副本闭包残留 + 921-932 注释块整段重复**

- 问题：批 A 收官注释（index.js:912-919）称激活域闭包副本「已整体删除」，但六个同名单实现仍在 index.js 且**全仓零调用**：`hardAudNodes`(482，正本在 status.mjs:90)、`weighedFastIds`(588，正本 ledger.mjs:90)、`intentEventAudience`(691，正本 ledger.mjs:84)、`weighedIntentIds`(732，正本 ledger.mjs:101)、`emotionState`(768，正本 emotion.mjs:84)、`weighedEmotionIds`(889，正本 emotion.mjs:147)。命令层各自从 `pulls`/`ledger` 取自己的正本，不走这些。另：921-932「叫醒（身体越线）」注释块一字不差连排两遍。
- 证据：grep 全仓（dsh-remember/），六名字在 index.js 内除定义外零引用；tool 层用的是 `emotionCommands.emotionState`（index.js:1688）。
- 后果：死副本没有 conditions/受众语义，与 912-919 注释自己警告的「谁顺手接回去待众缘就会静默失效」正好构成陷阱；双份实现是分叉温床。
- 建议修法：删除六函数与重复注释块；若怕误删，在定义处加一行「死副本，见 commands/*」注释过渡。
- 置信度：确证（grep 定义外零引用逐个核过）。

**R1A-05 | P2 | dsh-remember/index.js:553-560、651-660、843-886、985-994——快层/意图层读取面每拍全量 parse（批 D7 只治了情绪流）**

- 问题：`pullEmotion` 每拍调 `intentAllEvents`/`fastAllEvents`，二者都是 `readJsonLines(整本副本)` + 逐行 norm——intent 副本默认 ≥2000 行（copyCap=max(cap,2000)，book.js:456），fast 副本默认 500 行；`wakeBeat` 每分钟还把 fast 副本整读两遍（before 集 + fresh 集，index.js:985-988）。稳态每分钟约 3000+ 行 JSON.parse 起步，随 `intentMaxEvents` 配置（上限 5000）线性涨。
- 后果：有界但无谓的热路径 IO；与 R1A-03 叠加时（源 reset 死循环）再乘一倍。`emotionRows` 常驻索引 + 字节游标的模式（book.js:779-809）已证明可行，快/意图两张副本没跟上。
- 建议修法：把 `emotionRows` 模式推广到 fast/intent 副本（启动整读一次 + 增量拉取），`fastAllEvents`/`intentAllEvents` 改读内存索引。
- 置信度：确证（调用链逐行跟过）。

**R1A-06 | P2 | dsh-remember/index.js:402、546-549 对 core/protocol/book.js:85——执受/快层源路径硬编码 `.dsh-body`，不跟随 dsh-body 的自定义 dataDir**

- 问题：`bodyHome: join(resolveDshHome(), '.dsh-body')`（index.js:402，注释称「身体家目录由宿主注入」，实为本文件推导）；`fastSourcePath` 兜底也固定读 `resolveDshHome()/.dsh-body/config.json`（index.js:546-549）。而 dsh-body 支持自定义数据目录：`const dataDir = baseConfig.dataDir || join(resolveDshHome(), '.dsh-body')`（dsh-body/index.js:194）。
- 触发条件与后果：dsh-body 配了自定义 dataDir 时，`sproutMoodFile` 指向默认位置——`appendJsonLine` 会自动建目录**静默写成功**，但 dsh-body 读的是自己家的 mood-events.jsonl → 执受（识→身）整条反射弧静默断线；快层源同理找不到 body 的 eventsFile → 快层退回默认路径空转。
- 建议修法：从 dsh-body 的实际 dataDir（读其 config.json 或宿主注入）解析 bodyHome；至少在 `sproutMoodFile` 目录不存在时亮一行日志（现在是纯静默）。
- 置信度：确证（两侧源码对照；触发需 dsh-body 自定义 dataDir，部署现状未核）。

### P3（风格 / 文档 / 低危健壮）

**R1A-07 | P3 | core/protocol/book.js:202-203——loadBook 六连重试用忙等**：`const until = Date.now() + 100; while (Date.now() < until) {}` 每轮空转烧 CPU 100ms，坏账本场景启动阻塞事件循环至多 600ms。建议改 `setTimeout` 间隔或删（sticky 本身已是兜底）。置信度：确证。

**R1A-08 | P3 | core/protocol/io.js:31 对 dsh-remember/lib/store.js:248——normPath 双源已漂移**：io.js 写 `.replace(/[\\\\/]+$/, '')`（四反斜杠），store.js 写 `[\\/]`（两反斜杠）。功能等价（字符类重复元素），但 io.js:4-7 头注承诺「**逐字**同源复制」已不成立。本审查对 13 个共有函数做了逐字节比对：其余 12 个（ensureDir/readTextSafe/readJsonSafe/readJsonSafeSticky/atomicWriteJson/appendJsonLine/readJsonLines/readJsonLinesFrom/keepTailLines/tailLines/countLines/isUnder + isUnder 同款）全部逐字相同。建议：改回一致，并把「逐字同源」落到脚本（diff 共有函数）而不是口头纪律。置信度：确证。

**R1A-09 | P3 | core/intent.js:110——no-op 死代码**：`if (best === 'ask' && /[?？]/.test(s)) base = 2`——base 本就是 2（107 行），整句无效。建议删除或改为注释说明「ask 底子就是 2，不必抬」。置信度：确证。

**R1A-10 | P3 | core/protocol/book.js:56 + 全 core grep——core 仍带宿主专名，与清单第 2 查字面量尺不符**：`log: join(dataDir, 'dsh-remember.log')` 把宿主插件名硬编码进 core/ 的 Book 工厂——批 D11 纪律是「wire 常量住适配层」，`rememberTag`/`bodySourceTag` 注入了，日志文件名没注入。grep `'dsh'` 在 core/ 命中 12 处：此 1 处字符串 + 11 处注释（fit.js:21、fast.js:4、activation.js:9、book.js:17/44/47/57、io.js:4/7 等）。import 层确为 0（book.js/io.js 只 import node: 内置 + core 件），十二查 2 的**实质**过、字面（「grep 'dsh' 应 0」）不过。建议：log 文件名改由 `createBook` init 注入；审核清单措辞改「反向 import 为 0」。置信度：确证。

**R1A-11 | P3 | core/fit.js:70-73、138、171-174——isAbsolutePath 不认正斜杠盘符**：`s.includes(':\\') || s.startsWith('/')`——`E:/foo/bar` 形态被当相对路径，`joinUnder` 拼成 `<cwd>\E:/foo/bar` 废路径 → scope/path 两路拿不到证据（只漏判不误判，激活值偏低）。建议：`/^[a-z]:[\\/]/i` 认两种分隔符。置信度：确证（行为），后果轻微。

**R1A-12 | P3 | core/protocol/io.js:128-142、188-199——jsonl 读取器不剥 BOM**：`readJsonSafe`/`readJsonSafeSticky` 有批 D2 的 0xfeff 剥离，`readJsonLines`/`readJsonLinesFrom` 首行带 BOM 时该行 JSON.parse 失败被当坏行**静默丢弃**（副本首行、echo 首行均受影响）。BOM 事故家族（说明书 §七「三次事故家族」）的对角漏洞。建议：两处读取器对文本/缓冲首字节做同样剥离。置信度：确证（行为）；触发需外力（记事本存一次）。

**R1A-13 | P3 | core/protocol/book.js:816 + dsh-remember/index.js:943——feel.json / wake.json 回读非 sticky**：`readJsonSafe` 读失败静默回默认 → 启动瞬间撞上 sync 镜像拷贝（11-12 事故的同款病根）时，执受静默期（silentUntil）/叫醒冷却被静默清零。同文件其余读全是 sticky。建议：换 `readJsonSafeSticky`。置信度：确证（路径），触发概率低。

**R1A-14 | P3 | core/protocol/book.js:411-412——注释与行为矛盾**：注释「被撤回的原话只入档不进索引」，实际 `continue`（412）在 `appendJsonLine`（414）之前——撤回的原话行**既不入档也不进索引**，入档的只有撤回登记行（recall-\*）本身。行为自洽（重启重建索引时 loadIntentIndex 同样跳过），但注释会误导下一个改这段的人。建议：改注释为「被撤回的原话不抄不入索引，只抄撤回登记行」。置信度：确证。

## 三、测试盲区

1. **append 半批失败**：characterization 只钉了「游标随成功行推进、增量不重抄」（characterization.test.mjs:52-66）；没有「同批一行 append 失败 → 游标是否越过失败行」的用例——R1A-01 正是从这个缝里漏进在役代码的（批 D12 钉了 id 时机，没钉游标时机）。
2. **源裁旧重写 + 零新增**：fast.test.mjs:188 钉了 IO 层 reset 旗标，book 层没有「reset 后全部已抄 → 游标落不落盘」的用例（R1A-03）。
3. **双实例并发钉**：test/ 目录 grep 无任何 `instanceYielded`/`instance.lock` 相关用例——十二查 12 自述「21 个测试文件无一并发钉」是最贵发现，单例闸本身仍无测试；情绪心跳的让位缺失（R1A-02）恰好落在无钉区。
4. **loadEmotionIndex 的 id 去重**：book.test.mjs:184 钉了「增量不重不漏 + 截断 reset」，但没钉「文件里同 id 双行 → 内存只算一份」——正好是 R1A-02 双写的放大器。
5. **fit.js 路径形态**：无用例覆盖 `E:/`（正斜杠盘符）相对/绝对判定（R1A-11）。
6. **BOM 注入 jsonl**：批 D2 只测了 JSON 配置文件的 BOM 剥离；jsonl 首行 BOM 无用例（R1A-12）。
7. **双源纪律**：normPath 漂移（R1A-08）证明「characterization 与冒烟盯着行为」测不出**文本级**漂移（行为等价）——需要的是共有函数字节级 diff 脚本，目前没有。

## 四、改进建议（按杠杆排序）

1. **游标语义改为「最后一条成功行」**（修 R1A-01 + R1A-03 一刀）：`readJsonLinesFrom` 返回每行字节偏移；pull\* 维护「最后成功行尾」，失败即停在原地，reset/推进时无条件落盘。两个 P1/P2 根因同源，一次修掉。
2. **三条心跳共用一个 `shouldRun()`**：`instanceYielded() && enabled && <各自开关>` 收口成助手，wakeBeat/emotion beat/（未来 G-2 的循环）都走它——单例闸的检查点从「记得挂」变成「结构上必挂」（修 R1A-02，防下一个心跳再漏）。
3. **副本读取面统一 emotionRows 模式**（修 R1A-05）：启动整读 + 字节游标增量，`fastAllEvents`/`intentAllEvents` 读内存。
4. **bodyHome 真注入**（修 R1A-06）：`createBook` 的 init 里 bodyHome 由适配层从 dsh-body 实际 dataDir 解析；目录不存在时亮日志。
5. **双源纪律脚本化**（修 R1A-08 的复发面）：`tools/check-io-parity.mjs` 十几行，diff io.js 与 lib/store.js 的共有函数，进冒烟。
6. **死副本清扫**（修 R1A-04）：删六函数 + 重复注释；顺带把 index.js:912-919 的「已整体删除」注释改成与事实一致的清单。
7. **小件打包**（R1A-07/09/10/11/12/13/14）：忙等改掉、no-op 删掉、log 文件名注入化、正斜杠盘符、jsonl BOM、sticky 回读、注释勘正——都是十行内的独立小改，可凑一个批号一次过考卷。

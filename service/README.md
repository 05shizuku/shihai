# 识海服务壳（G-2 批 B · 12741 独立运作）

> R3 批 B（G-2 施工稿 §批 B + §0 契约十条）；R4 批 C（adapter 双模式 + 端到端字节级钉 + twin 收口）。
> 本目录是「脱离 DSH」的字面起点：同一个 Book（core/protocol/book.js）、同一组命令层
> （dsh-remember/commands/），由一个独立 Node 进程持有，HTTP 面绑 `127.0.0.1:12741`。
> 零依赖（node:http + node 内置）。

## 部署铁律（§0.7，先读这段）

**服务与 inline 插件不许同 dataDir 同跑。** 单实例锁是非接管式 claim：锁有人占着，
服务直接拒启并打真话（`InstanceLockedError`），绝不偷锁；inline 那头若后启动会按 D4
语义接管锁，服务会在下一请求起让位（503，真话：账本已由别的实例接管）。

服务化部署二选一：

1. 宿主插件改 `mode:'service'`（批 C 已落地，见下节「mode 部署口径」）；
2. 宿主**不装** dsh-remember 插件，由本服务单独持有账本。

**部署/验收三件套（R5 验收准备件）**：[deploy/acceptance.mjs](deploy/acceptance.mjs)（「关 DSH 验收」curl
全流程验收器，`--help` 看用法，`--selftest` 自检）· [deploy/OVERNIGHT.md](deploy/OVERNIGHT.md)（「跑一晚」
执行清单）· [deploy/rollback.md](deploy/rollback.md)（回滚预案）。

## mode 部署口径（R4 批 C）

`mode: 'inline' | 'service'`（默认 `inline`，一切照旧）与 `serviceUrl` 是 **apply 期定值**：
从宿主插件配置（baseConfig）读，与 dsh-body 的 `tickMs`/`dataDir` 同款先例——

- **不进 EDITABLE、不进设置页表单**（R1D-08 族病预防：EDITABLE 与表单 1:1 对表钉不许破）；
  手改 `<dataDir>/config.json` 里的 `mode`/`serviceUrl` 一律无效（热读不认它们）。
- **改 mode = 重载生效**：改完宿主插件配置要重载/重启插件，不是 2 秒热更。
- `mode:'service'` 时插件退化成一只转译外壳：九工具 execute 走 HTTP 打本服务
  （`X-Shihai-Token`，§0.3），七段注入按轮 pull `GET /sections`（审旗③：外壳按轮注入；
  受众不传 = 服务按账本现算，§0.2）；回执 = 命令层原样（HTTP 信封 `v:1` 由外壳剥掉）——
  **回执逐字不变**（`test/dual-mode.e2e.test.mjs` 字节级钉 + 回执深比是判官）。
- **本地不碰账本**（§0.7）：service 模式不 createBook、不 claim 单例锁、不跑拉取/叫醒心跳——
  账本的每一行都由服务写；唤醒编排放宿主/amikar 侧不动（审旗③）。
- `serviceUrl` 给了就用外部服务（token 读 `<dataDir>/service-token.json`——dataDir 必须
  就是服务的账本目录）；没给则插件在本进程**自起随机口**（`startServer({ home, port: 0 })`，
  服务自己非接管式 claim 锁；自起要求 dataDir 是 `<home>/.dsh-remember` 布局，自定义
  dataDir 请用 serviceUrl 指向按同目录起好的服务）。自起的服务随插件卸载收掉。
- token：服务首启动写在 `<dataDir>/service-token.json`（0600）；外壳每次启动读回复用，
  删掉即轮换（服务侧重启后 token 不变）。
- 设置页的 `/dsh-remember/*` 数据路由在 service 模式**不挂**（那四条要本地账本）；
  面板数据走本服务的 HTTP 面。

## 双模式端到端钉（§0.5/十三③，批 C 出生日在场）

`dsh-remember/test/dual-mode.e2e.test.mjs`：同一命令序列（remember 带 refs → recall →
narrate → transform → vikarma → forget → memory_list）临时 home 两跑——inline 直跑 vs
service 模式走 HTTP——断言 memory.json / lines.jsonl / echo.jsonl / vikarma.jsonl **字节级
一致**、intent.jsonl / fast.jsonl 按行 hash 一致（副本行带 copiedAt，G-1 批①②快照口径）；
外加段挂载钉（审旗②：`/sections?audience=solo` 非空且七段齐全、外壳注入与回执逐字一致）与
privacy 钉（§0.10：private 条在 service 模式的 her 面不出现，deep 才见）。

## 家目录与端口

- 家目录解析：`SHIHAI_HOME` ?? `DSH_HOME` ?? `~/.dsh`（口径同 tools/exam）。
- 账本目录：`<home>/.dsh-remember`（与 inline 默认同一本账；改 `dataDir` 是插件配置的事，服务壳不另开口子）。
- 端口：默认 `12741`，env `SHIHAI_SERVICE_PORT` 可换；只绑 `127.0.0.1`（本机服务也不裸奔，§0.3）。
- 日志：`<dataDir>/service.log`（makeFileLogger，512KB 滚动）；错误一律落日志，不静默。

## token（§0.3，fail-closed）

- 位置：`<home>/.dsh-remember/service-token.json`，0600，内容 `{ token, createdAt }`。
- 首启动自动生成（`crypto.randomBytes(32).toString('hex')`），之后每次启动读回复用；
  删掉该文件 = 轮换 token。
- 全路由校验请求头 `X-Shihai-Token`：缺失/错误 → **401**；鉴权组件本身不可用 → **503 拒绝服务**。
  没有 token 的服务不启动。
- 注：0600 在 Windows 上由 NTFS ACL 承担，POSIX 位不生效（文件仍只落在用户目录下）。

## 启动

```bash
# 前台跑（Ctrl+C 停，锁会摘掉）
node service/server.mjs

# 换端口
SHIHAI_SERVICE_PORT=12741 node service/server.mjs
```

编程面：`startServer({ home?, port?, host?, echo? })` → `{ port, host, close, token, tokenFile, home, dataDir }`
（`port: 0` 取随机口，测试用；启动失败抛真话：锁被占 / 端口被占 / token 建不出）。

## 路由（批 B 十条 + 批 C 补三条 + R9 D-3 第一步一条 = 十四条，全部过鉴权）

| 路由 | 方法 | 说什么 |
|---|---|---|
| `/health` | GET | 三项自检（§0.4） |
| `/status` | GET | 全内存口径 buildStatus（逐字段同 inline） |
| `/remember` `/narrate` `/transform` `/vikarma` `/forget` | POST | 写路径五件（body 带 `cwd`/`sessionId` + 工具参数） |
| `/recall` | GET | `q/limit/kind/group/full/deep/include_sealed` + `cwd/sessionId` |
| `/sections` | GET | `audience=solo/private/group:<id>`（§0.2，缺省按账本现算） |
| `/events` | GET | lines/echo/vikarma 字节游标增量 `{events, next}`（事件对象带 v:1） |
| `/memory_list` `/emotion_state` | GET | 批 C 补（`cwd/sessionId` / `limit`）——九工具完整双模式 |
| `/emotion_tune` | POST | 批 C 补（body 同 emotion_tune 工具参数）——九工具完整双模式 |
| `/os/rules` | GET/POST | R9 D-3 第一步：GET 全量行（append-only 账本行原样，含被顶替旧行；`bad` 坏行真话）；POST 追记一条 `{kind, scene, topic?, rule, enabled?}`——kind ∈ 六枚举、rule ≤500 字、id 自动 `os_NNNN` 顺延、`source` 服务端写死 `web-panel`（客户端带 source → 400），落盘 append-only + fsync |

回执 = 命令层原样 + `v:1` 信封（§0.1）；批 C 的三条新路由同款，冻结期不私扩字段。

## curl 全流程

```bash
HOME_DIR=~/.dsh   # 或你的 SHIHAI_HOME
TOKEN=$(node -e "console.log(JSON.parse(require('fs').readFileSync('$HOME_DIR/.dsh-remember/service-token.json','utf8')).token)")
H="X-Shihai-Token: $TOKEN"
B=http://127.0.0.1:12741

# 三项自检：进程在 / 账本可写（探针写删）/ 游标新鲜（三缺一 ok:false 逐项带数）
curl -s -H "$H" $B/health

# 写：三问能答就答
curl -s -H "$H" -H "content-type: application/json" -d '{"text":"服务壳立住了","weight":0.9,"changes":"多了一条独立入口","will_do":"下次直接用服务"}' $B/remember

# 翻：按词（deep=true 才见深观层）
curl -s -H "$H" "$B/recall?q=%E6%9C%8D%E5%8A%A1&limit=5"

# 段：受众参数 solo / private / group:<id>（缺省按账本现算）
curl -s -H "$H" "$B/sections?audience=solo"

# 面板：全内存口径，逐字段同 inline buildStatus
curl -s -H "$H" $B/status

# 事件：lines/echo/vikarma 读侧字节游标增量，{ events, next }；next 原样带回来只拿新的
curl -s -H "$H" "$B/events"
curl -s -H "$H" "$B/events?since=<上次的 next>"

# 思量 / 转识 / 违熏 / 调轻
curl -s -H "$H" -H "content-type: application/json" -d '{"narrative":"我看最近的自己：……","changes":"…"}' $B/narrate
curl -s -H "$H" -H "content-type: application/json" -d '{"seedId":"r_xxx","insight":"我从中明白了……"}' $B/transform
curl -s -H "$H" -H "content-type: application/json" -d '{"seedId":"r_xxx","reason":"未触发","actual":"这轮没做"}' $B/vikarma
curl -s -H "$H" -H "content-type: application/json" -d '{"id":"r_xxx","mode":"fade"}' $B/forget

# 批 C 补的三条（九工具完整双模式）
curl -s -H "$H" "$B/memory_list?cwd=&sessionId="
curl -s -H "$H" "$B/emotion_state?limit=8"
curl -s -H "$H" -H "content-type: application/json" -d '{"emotion":"warm","to":1.2,"reason":"……"}' $B/emotion_tune
```

回执 = 命令层原样（`ok/id/note/items/origins/resurrect?…`），HTTP 信封额外带 `v:1`
（§0.1：任务对象带版本；`/events` 的事件对象同样带 `v:1`）。冻结期不私扩字段。

## /health 三项（§0.4）

| 项 | 判什么 | 带什么数 |
|---|---|---|
| process | 进程在（能答即是证据） | pid、uptimeMs |
| ledgerWritable | `<dataDir>` 探针文件写→读回→删 | ms（失败带 error） |
| cursor.fast / cursor.intent | 源有新货而游标 10 分钟没动 = 抄写停了；静夜不误报；层关了/还没源内容不算病 | cursorMtimeMs、sourceMtimeMs、lagMs |

三缺一 → `ok:false`。10 分钟窗 = 情绪心跳（默认 1 分钟一拍）的 10 倍余量。

## /sections 与受众（§0.2）

`GET /sections?audience=`，值：`solo` / `private` / `group:<id>`；缺省按账本现算
（ledger.currentAudience）。受众判定与召回过滤是同一组函数（currentAudience + audienceVisible，
ADR-0005；覆盖只发生在请求窗口内的「这一轮谁在听」，过滤本体在命令层单实现）。
受众机档位（off/soft/hard）仍按 `<dataDir>/config.json` 的 `recallAudience`——与 inline 同一份配置。

## 深观层（§0.10，服务面强制契约）

private 过滤经命令层自动继承：`/sections`（hardAudNodes）、`/recall`（searchable 池，
deep=true 才见）、`/status` 的 her 面（注入段/叙事）。`/events` 是出向面，同纪律从严：
private 留痕行正文与 deep echo 的 query 出门前打码「（深观）」（游标照走，对账不受影响）。
`/status` 的 `stars`/`privacy` 是操作者面板（设置页同口径，全可见）。

## 「跑一晚」验收（部署阶段执行，本批只落指引）

1. 关 DSH 宿主（或确认不装插件），起服务：`node service/server.mjs`。
2. 记下基线：`/events` 的 `next`、`/status` 的 `rawLines/rawEchoes`、`check.mjs` 对账输出。
3. 让账照长：快层/意图层有源就等心跳抄（默认 1 分钟一拍）；没有源就隔几小时 curl 一次
   `/status`（它自带增量拉取）。
4. 次日验收：`check.mjs` 对账零差异；lines/echo 只增不减；`/health` 三项 ok:true；
   `/events?since=基线next` 拿到隔夜增量；重启服务后 token 不变（复用）、账从断点继续。
5. 回滚 = 停服务、宿主插件回 inline：账本格式零变化（§0.8），原样接管。

## 已知边界（真话账）

- 唤醒编排在宿主/amikar 侧（审旗③，批 C 不碰叫醒）：服务不叫醒，`/status` 的 wake 块
  `enabled:false`；`mode:'service'` 的插件壳也不跑本地叫醒/情绪心跳（账本在服务，
  情绪心跳在服务的 server.mjs 里）。
- `mode:'service'` 下设置页的 `/dsh-remember/*` 路由不挂（要本地账本）；面板数据走服务面。
  服务模式的隔离第三层（注册壳 scopeOk 闸）在场，第一二层（restrict/guard）未挂——范围外
  会话的工具调用一律被 REJECTS 回执拒（同判据同文案），段不挂。
- service 模式的外壳自起要求 `<home>/.dsh-remember` 布局；自定义 dataDir 用 `serviceUrl`。
- `listWorkspaces` 恒空（服务没有宿主工作区注册表）。
- 服务读面吃 fastRaw/intentRaw 内存镜像（R1A-05 纪律）；commands 层的整读版 fastAllEvents
  是 R1D-05 在账旧债（inline 同欠），服务面没背进新家。
- 深观过滤的覆盖面与 inline 逐字对齐（hardAudNodes/searchable/visibleNodes）；`/status`
  里 `stars` 之外的 `self.slots`、`habits.candidates`、`sealed` 三处是 inline 既有的直读面，
  本批不扩大也不收窄（原样兑现同一组过滤 = §0.10 的字面要求）。
- 初始化组装（配置清洗/快/意图层启动读/镜像读面）R4 批 C 起统一住
  `dsh-remember/lib/runtime-init.mjs`（inline 与本壳同调，批 B 的同源双拷 twin 已删）。

# shell —— 她自己的壳（R6 批 A：最小闭环 · 批 C：通道收编）

> 施工稿：`docs/壳-施工稿.md`（§0 契约 14 条 = 本目录的施工合同）。批 A 范围 = 最小闭环：
> 收话 → 组装 → 调模型 → 工具循环 → 回话 → 落账，全链在测试面长大；**不含** transport 桥换轴
> （批 C）、Web 页（批 D）、OS 编译器（批 B）。
> 批 C（通道收编）= 桥 transport 双模式模块（新文件，不接线）+ urge 灯钩子（#30）+ 身体托管
> 适配（#37 甲案第一步）——三者本批全部**落代码 + 测试，不切生产**（桥现役 transport=dsh 照跑、
> 生产身体 v1 照跑；切换 = 部署日）。

## 组件落点（§3.2 十二件里批 A 的十件）

| 组件 | 文件 | 一句话 |
|---|---|---|
| 壳入口 + HTTP 面 | `server.mjs` | 启动序：锁 → 凭证 → 配置 → 总线 → 会话 → 通道 → 监听；`POST /hook/qq`（同步应答）、`POST /chat`、`GET /health`、`GET /status`；心跳 60s |
| 钩子总线 | `bus.mjs` | 注册表 `{type, filter, action}`；事件 id 幂等去重；失败必留 code（L244） |
| 会话管理 | `sessions.mjs` | `<home>/shihai-shell/sessions/<sid>.jsonl` append-only + fsync；崩溃收尾行；坏行隔离；折叠遮蔽不删除 |
| OS 组装器 | `prompt.mjs` | 固定顺序：OS 段（批 B 位）→ 情绪/身体段 → 账本七段 → 工具纪律段（批 B 位）；audience 显式传参 |
| 预算估算 | `estimate.mjs` | 万卷口径同源复制（CJK 1.2 / 其他 0.25）+ 水位闸 0.8 |
| 对话循环 | `agent-loop.mjs` | 确定性状态机；工具串行 + 单调用 30s 超时；溢出压缩重试一次 |
| 模型通道 | `model-channel.mjs` | deepseek-account（Messages + `x-dsh-auth-token`）/ openai-completions（Bearer）双适配器；retry 照抄（5 次 / 500ms→10s）；failover chain / 熔断 5min / 冷却回主 10min；401 清凭 + outage 旗标 |
| 工具面 | `tools.mjs` + `tools-specs.mjs` | 九工具 = 12741 客户端；回执剥 v:1 信封不剥包裹；超长截断 + spill 留证；九件之外 REJECTS 同文案挡下 |
| 配置 + 凭证 | `<home>/shihai-shell/config.json` + `credentials.json`（0600） | 凭证 fail-closed：不在/读不出/键缺 = 拒启打真话（值永不进仓） |
| 会话账目录 | `<home>/shihai-shell/sessions/` + `usage.jsonl` + `spill/` + `lock` + `shell-heartbeat.json` + `outage.json` | 壳数据分柜，账本永远只在 12741 |

## 跑法

```powershell
# 起壳（生产形状；启动纪律见 run-shell.cmd 头注）
node shell/server.mjs

# 全部测试（51 项：组件单测 + 最小闭环 e2e；临时目录 + 夹具 mock，绝不碰真账/生产 12741）
node --test shell/test/
```

## 凭证结构（写结构不写值——值手工放入，不进仓）

```json
{ "v": 1, "channels": { "<凭证键>": { "token": "…" }, "<另一通道>": { "apiKey": "…" } } }
```

配置通道表点名 `credential` 键名；键缺 = 壳拒启。HTTP 401 → 壳清凭（文件去键，0600 原子写）→ outage 旗标。

## 批 B 的 OS 组装位接口面（壳侧已留位）

`shell/prompt.mjs` 的 `assemble()` 返回 `os = { text:'', used:[], dropped:[], note }`：
批 B 在 `GET /sections?audience=<aud>&os=1&topic=<csv>` 响应体多出 `os` 键后，把 `os.text`
填进这里即挂段（拼装顺序已按 §4.4 把 OS 段排最前；缺省不带 os=1 时本批响应字节级零变化）。
工具纪律段随 os 编译账一起到（§4.2 定序）。

## 判官（批 A 全绿实录）

① `node --test shell/test/` 51/51；② 五套件零回归（remember 339 / bridge 122 / body 76 / reach 54 / service 9）；
③ 冒烟 412 / 93 / OK / 53 + smoke-client 全过；④ 考卷双门 `--gate` exit 0（dsh-remember 下勿设 DSH_HOME）；
⑤ `tools/share-check.mjs` exit 0（shell\ 文件 `git add -N` 进扫）。

## 批 C（通道收编）落点与挂载位

| 件 | 文件 | 一句话 |
|---|---|---|
| transport 双模式 | `dsh-qq-bridge/lib/transport.js`（**新文件，index.js 零接线**） | `dsh` = 现行为原样（挂起→prompt→认领链照役，收发闸逐字继承）；`shell` = POST 壳 `/hook/qq` 同步应答制（认领竞态族结构性消失，§2.1 注）；一场一锁（进程级登记表，同通道第二个拒立）；回滚门 = 桥配置 transport 一行回 'dsh' |
| urge 灯钩子 | `shell/urge-hook.mjs` + `shell/proactive.mjs` + `server.mjs` 追加挂载位 | tick 读 amikar 侧 urge.json（`cfg.urgeStatePath` 缺省空 = 休眠，reach 在 DSH 侧照役）；parseUrge/renderUrgeText 从 dsh-reach 单实现复用（裁决器语义逐字继承）；亮灯未消费 → 任务对象 kind:'proactive'（**零契约扩展**：事件对象值域一字不动，任务对象 kind 值域本就含 proactive）→ 批 A loop 同一状态机 → 回话任务对象（部署日经桥私聊 deliver，onReply 槽已留）；幂等双闸 = 总线 id 去重 + `<shellDir>/urge-consumed.json` 消费凭据（重启不二叫） |
| 身体托管 | `shell/body-host.mjs` + `server.mjs` 追加挂载位（缺省不挂） | 壳 tick 喂 dsh-body v2 纯逻辑核：读 `<bodyHome>/state.json`（v1 → `migrateStateV1toV2` 迁移）→ mood-events 游标增量归一（`readMoodEvents` 单实现复用；V2-3 未收口故自带最小适配器，合并时归一）→ 核 tick → 写回 state + 快层词汇 body-events.jsonl（账照长）+ 游标侧账 `shell-host.json`；**SHIHAI_BODY_HOME / opts.bodyHome 显式点名身体家才起拍**（生产 .dsh-body 归 v1 在役 tick，双写 = 事故）；双喂同核一致钉（C0-12）在 `shell/test/body-host.test.mjs` |

批 C 新增测试：`shell/test/transport.test.mjs`（12）/ `shell/test/urge.test.mjs`（7）/ `shell/test/body-host.test.mjs`（12）——判官实录见下。

## 判官（批 C 全绿实录，2026-12-01）

① `node --test shell/test/` 82/82（批 A 51 基线零回归 + 批 C 新 31）；
② 五套件零回归（remember 351 / bridge 122 / body 112 / reach 54 / service 11）；
③ 冒烟全家（remember smoke / bridge smoke / body smoke / reach smoke / smoke-client）全过；
④ 考卷双门 `--gate` exit 0（数字预期零变化）；⑤ `tools/share-check.mjs` exit 0
（allowlist 补记一条：身体 v2 迁移夹具升序占位数 123456789——V2-2 遗留，批 C 收口补记）。

## 批 E（断供与凭证收口）落点（R6 壳批 E，2026-12-01）

| 件 | 文件 | 一句话 |
|---|---|---|
| 断供规则应答器 | `shell/responder.mjs`（新件） | 十四⑥规则应答器：旗标/竿在 → 不走模型回固定真话（每日 ≤3 防轰炸，限额随状态账持久）；`outage.jsonl` 起止两行；探活拍 10 分钟（真实流量探活，不造假探针）；恢复补告「断供 X 分钟，期间记了 N 句未回」随第一轮回话；旗标遗立即接管续竿（重启面），收旗幂等双写；灯票攒着不叫（origin=self → OUTAGE_HELD，不回不记） |
| 断供钉字面 | `shell/model-channel.mjs`（追加） | `OUTAGE_FIXED_TEXT`（「服务暂时够不着。……」文案单源）；全链失败（401/网络断/熔断全歇，非 IGNORE 族）→ `raiseOutage` 置位 + onOutage 旗标回调；`outageActive()` 观测面 |
| 断供闸 | `shell/agent-loop.mjs`（追加） | shouldGate 三分支：held（灯）/ respond（规则应答，user 行自记形状逐字同循环）/ probe（到拍的本轮即探活）；探活成功 → 收行 + 补告随回话；断供型失败（ChannelError 非溢出/请求形状/图片族）失败面 payload 从空话换固定真话字面（批 A 失败形状「payload:{text:固定真话}」的兑现） |
| 拔 key 演练三件套 | `shell/test/drill-keyloss.test.mjs`（演练脚本 7 钉）+ `shell/docs/drill-keyloss.md`（演练手册 + 轮换清单） | ①三态拒启+零泄漏 ②401 拔 key e2e（字面/账痕/旗标/起行/防轰炸）③轮换→重启→接管续竿→探活自动回（新 token 端到端到模型）④402 全链断供 e2e（不清凭）⑤loop 级探活恢复 ⑥假钟单元（日界/拍/接管/收行幂等）⑦share-check 联动字面钉 ⑧灯票攒着不叫；手册 = 生产拔 key/断网/轮换操作单（TEST_ 形假值口径） |
| share-check 黑名单 | `tools/share-check.mjs` | ④ 敏感文件名 + `credentials.json`（壳凭证——真值只住家目录 0600，仓里出现同名即红，§0.6 契约 6 落刀行）；selftest 脏夹具增壳凭证件 + 双断言（④ 文件名 + ⑥ 密钥形值——credentials 形值进扫即红） |

## 批 D（Web 聊天页）落点与挂载位

| 件 | 文件 | 一句话 |
|---|---|---|
| Web 聊天页 | `shell/web/index.html`（**新文件**） | 单文件原生 JS 零依赖零构建（无 CDN 无外链无 node_modules）；对话流 = 会话账回放 + 输入框（POST /chat，scene=private:companion 同伴白名单场）+ 会话册名（首句截断）+ 星图入口 + 健康角标；深夜底色家族（dsh-remember/ui.html 同族色板）；移动端可用（viewport + 软键盘适配：coarse 指针 Enter 不发送） |
| 路由挂载 | `shell/web.mjs`（**新文件**）+ `server.mjs` 三处纯追加（import 行 / 挂载块 / 404 前分发行） | GET / 与 /web 页面托管（照 service /ui 先例：?token= 验签 → 派发会话 cookie → 出页面；无 token 401 真话页）+ GET /web/session 册尾回放（**每次读盘**——刷新不失史的根；坏行计数如实返回）；web-token 文件 `<shellDir>/web-token.json`（0600，首启生成、重启复用、删掉即轮换） |
| 测试 | `shell/test/web.test.mjs`（**新文件**，7 钉） | 页面托管 200/401/cookie 派发（/ 与 /web 两口）/ 数据面闸（cookie 与 X-Shihai-Token 头过闸；服务 cookie 名不串门）/ /chat e2e 批 D 场（输入→loop→回话落账 + 事件 v:1 形状）/ 刷新不失史（盘上直写也回放）/ 零依赖 + 移动端 / web-token 轮换 / fail-closed 503 |

批 D 关键决策（档位：约定，出处=本批）：

- **cookie 名 `shihai_shell_token` 与服务侧 `shihai_token` 刻意不同名**——cookie 不隔离端口
  （RFC 6265），同主机 12741/12742 同名会互相踩（谁后派发谁顶掉谁）。
- **受众显式传参（§0.3）**：页面输入显式带 `scene=private:companion`（同伴白名单场——页上说话的
  是同伴；§五批 D 钉「受众显式」的落值），/chat 批 A 形状零改动（body.scene 本就收）。
- **companionName 配置驱动**（隐私随仓公开，无真昵称进仓）：消费点 = `shell/web.mjs` 单点
  （读 `<shellDir>/config.json` 原文；壳核心不消费——R6A-001/002 消费点清单口径），缺省「同伴」。
- **显示面纪律核对结论**（§0.8 / P0② 契约 6 / philosophy）：聊天页是她的对话面——对话流渲染
  user/assistant 原文（包裹是模型上下文出口的护甲，本就不在她的话里）；工具行只显示动作与结果
  状态、不展开回执 note（包裹不进同伴显示面，设置页/星图「同伴仪表盘不包裹」边界同族）；
  页面不包裹、不剥任何文本（壳内不写第二套包裹/剥标签文案）；system 行逐字回放（真话面）。
- **web-token fail-closed**：token 建不出 → 页面与册尾 503 拒服务（fail closed），壳其余路由
  照役（QQ 回话不陪葬）；星图入口 = /ui?token= 先例（服务 token 只在已过本壳闸的 loopback
  页面上流转；服务 token 不在时回落裸 /ui，由服务侧 401 页面提示）。

## 判官（批 D 实录，2026-12-01）

① `node --test shell/test/` **96/96 全绿**（批 A/C 基线 82 零回归 + 批 D 新 7 + 批 E 断供收口 7
——批 E 在途件 drill-keyloss.test.mjs 曾有「测试打完后进程不退出」挂死与演练②红，批 E 侧
当日内修复，终跑整测无排除口径）；
② 六套件零回归（remember 351 / bridge 122 / body 112 / reach 54 / service 11 全绿）；
③ 冒烟全家（412 / 93 / OK / 53 + smoke-client）全过；
④ 考卷双门 `--gate` exit 0（「体检」「她说相信我」两题门内波动，R4/R5A 判官先例口径；
负题 5 全沉默）；
⑤ `tools/share-check.mjs` exit 0 + selftest 21 全过（allowlist 补记三条**批 D 之前已在 HEAD**
的既有夹具常数：0733390 = R7 批 C 提交短哈希（审计总账引用，R3A-011 族规）/ 1766966400 =
transport.test OneBot mock 秒级时间戳 / 128000 = urge.test contextWindow 常数——三发命中均
非批 D 文件引入，收口补记）；批 D 新文件 `git add -N` 进扫零命中。

## 批 D 增量：模型密钥配置区（R6 壳批 D 密钥配置，R8）

维护者点名的「配置 key 的地方」：页上填 key 保存，**不用手改 `credentials.json`**。

| 件 | 文件 | 一句话 |
|---|---|---|
| 页面区 | `shell/web/index.html`（追加「模型密钥」`<details>` 折叠面板） | 每通道一行：凭证键名 / describe 状态（配了·缺）/ password 输入框（`autocomplete=off`）/ 保存按钮 / 回执行；深夜底色家族沿用本页 input+btn 样式；**不回显任何已有值**（留空 = 不改），保存成功即清空输入框 |
| 路由 | `shell/web.mjs`（追加两条）+ `server.mjs`（挂载处多传 `cfg` / `credentials`） | `GET /web/credentials` 状态面（每行只报 describe + 形状 kind，**响应无值**）；`POST /web/credentials {channel, apiKey}` 写面：鉴权同款 cookie/`X-Shihai-Token` → channel 必在 `config.channels` 的 credential 集内 → apiKey 非空且 ≤ 512 → `credentials.set()` → 回执 `{hot, restartRequired, status}` |
| 凭证写面 | `shell/config.mjs`（`loadCredentials` 增 `set(key, value)`） | **重读现文件 → merge → atomicWriteJson(0600)**：别处追写的键不被本进程旧快照覆盖；同键整条替换为 `{apiKey}`（读取侧 token 优先，两字段并存会让旧值复活）；写盘成功后才动内存 |
| 测试 | `shell/test/web.test.mjs`（追加 3 钉） | 写入钉（401 无凭 / 坏通道名·空·超长 400 / 盘上形状 / merge 不覆盖 / GET 零值 / 日志零值）+ 热生效钉 + 页面钉 |

**热生效结论（核对，不是猜）**：`model-channel.mjs` 的 `attemptWithRetry` **每次调用都现取**
`credentials.channels[ch.credential]`，凭证对象是 `createChannel` 闭包持有的同一引用、壳生命周期内
不换对象 → `set()` 落盘后同步内存即**热生效**，下一次模型调用用新值，**不需要重建通道、不需要重启
壳**（不选「重建 channel」的理由：会丢熔断/冷却状态 breakerUntil/active，代价更大）。页面文案只照
服务端响应里的 `hot` / `restartRequired` 说，服务端哪天换成要重启的形态，页面改一个字即如实改口。

纪律：页面不回显、日志零值（只记「通道 X 已更新（describe：配了）」）、share-check 密钥形值零命中
（测试一律 `TEST_` 假 key）。Windows 权限口径：`atomicWriteJson` 的 0600 是 POSIX 位，Windows 上
真正管用的是 ACL，而它随 `<shellDir>` 继承——**不放松**（不新增 principal、不放宽既有 ACE），与
`clear()` / `web-token.json` 写盘同一条既有口径；收紧到单账户（`icacls /inheritance:r`）留部署日
（`TODO-DEPLOY-ACL`）。

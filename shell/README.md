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

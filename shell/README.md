# shell —— 她自己的壳（R6 批 A：最小闭环）

> 施工稿：`docs/壳-施工稿.md`（§0 契约 14 条 = 本目录的施工合同）。批 A 范围 = 最小闭环：
> 收话 → 组装 → 调模型 → 工具循环 → 回话 → 落账，全链在测试面长大；**不含** transport 桥换轴
> （批 C）、Web 页（批 D）、OS 编译器（批 B）。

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

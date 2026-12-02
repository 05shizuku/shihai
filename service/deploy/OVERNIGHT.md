# 「跑一晚」执行清单（关 DSH 验收 · 部署阶段）

> R5 验收准备件。依据：docs/G2-服务层-施工稿.md §0.6（关 DSH 验收原文：服务独立进程 curl 全流程
> + 跑一晚账照长——隔夜后 lines/echo 只增、游标推进、/status 正常）与 §0.7（单实例：inline 与
> service 不许同 dataDir 同跑）；配套：service/README.md（部署铁律/curl 全流程）、
> service/deploy/acceptance.mjs（全流程验收器，--help 看用法）、service/deploy/rollback.md（回滚预案）。
>
> 执行人：维护者（排停机窗口后的手动动作）。本文用 `<home>` 指服务账本的家目录、`<dataDir>`
> 指 `<home>/.dsh-remember`、`<仓根>` 指本仓检出根——不写任何含用户名的真路径。
> 勾选纪律：做完一项勾一项；任何一步卡住 → 停，按第 5 节触发条件决定回滚。

---

## 0. 前置检查单（动服务之前）

- [ ] **0.1 关 DSH 宿主——二选一，先想清楚差别**（§0.7：inline 与 service 不许同 dataDir 同跑）：

  | 方式 | 做法 | 后果与代价 |
  |---|---|---|
  | A · 宿主侧停 dsh-remember 插件 | 宿主设置里停用/卸载 dsh-remember 插件（或把插件配置改 `mode:'service'` 重载） | 宿主其余功能照常；**必须核实插件确已停**——inline 若还在跑或后启动，按 D4 接管语义会抢走锁，服务在下一请求起让位（503，真话：账本已由别的实例接管） |
  | B · 整个关 DSH | 退出 DSH 宿主进程 | 最干净：无人抢锁，服务独占账本；代价 = 宿主其他插件全停（身体/桥等都不在了） |

  - [ ] 选定方式并执行（本验收选 **B** 最稳——§0.6 的「关 DSH」字面口径）；
  - [ ] 核实：宿主面板上 dsh-remember 的九工具不再应答（或宿主进程已退出）。

- [ ] **0.2 单实例锁确认**：`<dataDir>/instance.lock` 不在，或属死进程。
  - 看锁：`Get-Content <dataDir>\instance.lock`（内容带持锁 pid）；
  - 验 pid：`Get-Process -Id <pid>` 报「找不到」= 持锁进程已死（陈旧锁，服务会按陈旧锁接管并打日志）；
  - pid 还活着 → 先把那个进程停掉（多半就是没关干净的 DSH/旧服务），**别手删活锁**。

- [ ] **0.3 token 就位**：`<dataDir>/service-token.json` 存在（服务首启动自动生成，重启复用；
  删掉该文件 = 轮换 token）。取值备用（不打进任何聊天/记录）：

  ```powershell
  node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).token)" <dataDir>\service-token.json
  ```

- [ ] **0.4 磁盘空间**：`<home>` 所在卷余量够一晚追加（账本是追加型小文件，service.log 512KB 滚动；
  情绪流/lines 随源增长——有源的一晚通常毫升级）。

  ```powershell
  Get-PSDrive <home 所在盘符> | Select-Object Used,Free
  ```

- [ ] **0.5 端口空着**：`netstat -ano | findstr :12741` 无输出（有 → 上一个服务还活着，先按第 5 节停干净）。

## 1. 启动步骤

- [ ] **1.1 在 `<仓根>` 起服务**（前台或常驻，二选一）：
  - 前台（窗口别关，Ctrl+C 停，锁会摘掉）：

    ```powershell
    node service\server.mjs
    ```

  - 常驻（日志重定向 + 记下服务 pid，推荐用于过夜）：

    ```powershell
   > WMI 作业逃逸法（宿主重启不连坐——宿主作业对象带 KILL_ON_CLOSE，start 系全部连坐；WMI 创建的进程挂 WmiPrvSE 名下天然在作业外）：powershell -Command "Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'cmd /c "E:\大肥鱼\shihai\service\run-service.cmd"' }"
    $p = cmd /c start "shihai-service" /min "E:\大肥鱼\shihai\service\run-service.cmd"（独立最小化窗口拥有 node——宿主重启不连坐，R6 实测教训）
    $p.Id   # 记进值班记录
    ```

  - 注：服务自己的运行日志在 `<dataDir>/service.log`（512KB 滚动，错误不静默）；
    上面的重定向只是控制台回声的另一份，两处都要看。

- [ ] **1.2 确认监听**：`netstat -ano | findstr :12741` → `127.0.0.1:12741` LISTENING，pid 与 1.1 一致。
- [ ] **1.3 起服日志看一眼**：`<dataDir>/service.log` 应有「服务起 v…：http://127.0.0.1:12741（home=…，token=…）——
  单实例锁 …（非接管式 claim）」；有 InstanceLockedError / EADDRINUSE → 按真话处理后再来。

## 2. 起好判定 = 验收器全绿（acceptance.mjs 一轮）

- [ ] **2.1 跑全流程验收**（带 --cleanup，探针收尾不留现行垃圾）：

  ```powershell
  node service\deploy\acceptance.mjs --url http://127.0.0.1:12741 --token-file <dataDir>\service-token.json --cleanup
  ```

  - 全绿（PASS 15/15+清理 3 项，exit 0）才算起好；任何 FAIL → 按逐项明细排查，别带病过夜。

- [ ] **2.2 记基线（抄进值班记录，三样）**：
  - `/events` 的 `next`（验收器输出「基线」行里有）；
  - `/status` 的 `rawLines` / `rawEchoes`（同上）;
  - 此刻 `lines.jsonl` / `echo.jsonl` 的行数（对账口径见 4.1）：

    ```powershell
    (Get-Content <dataDir>\lines.jsonl | Measure-Object -Line).Lines
    (Get-Content <dataDir>\echo.jsonl | Measure-Object -Line).Lines
    ```

## 3. 隔夜观察点（睡前与任一醒来看一眼）

- [ ] **3.1 该只增的文件**（§0.6 硬指标：**lines/echo 只增不减**）：
  - `<dataDir>/lines.jsonl`、`<dataDir>/echo.jsonl` —— 一晚只增（快层/意图层有源就等心跳抄；
    完全静夜不增也不算病，但**减了 = 立刻回滚**）；
  - `<dataDir>/vikarma.jsonl` / `emotion.jsonl` —— 视源与操作，不动不算病。
- [ ] **3.2 /health 该全绿**（三项自检：进程在 / 账本可写 / 游标新鲜；三缺一 ok:false 逐项带数）：

  ```powershell
  curl.exe -s -H "X-Shihai-Token: <token>" http://127.0.0.1:12741/health
  ```

- [ ] **3.3 错误日志阈值**（`<dataDir>/service.log`）：

  ```powershell
  (Select-String -Path <dataDir>\service.log -Pattern '异常|出错|单例闸' | Measure-Object).Count
  ```

  - 口径：出现即查原因；一晚累计 ≥ 10 条或连续两次观察都在涨 → 升级处理（见第 5 节）。
- [ ] **3.4 心跳在拍**：`/status` 自带增量拉取（emotionTickMinutes 默认 1 分钟一拍）；
  睡前打一次 `/status`，醒后再打一次——服务没僵（有回执就是在拍）。

## 4. 次日早对账（§0.6 的验收闭环）

- [ ] **4.1 行数对账**：再数一遍 `lines.jsonl` / `echo.jsonl` 行数，与 2.2 基线比——**只增不减**。
- [ ] **4.2 游标推进**：拿 2.2 的基线 `next` 打增量：

  ```powershell
  curl.exe -s -H "X-Shihai-Token: <token>" "http://127.0.0.1:12741/events?since=<基线next>"
  ```

  - 隔夜有新行 → `events` 非空且 `next` 变了（游标推进）；完全静夜 → events 可空，
    但用 2.1 验收器复跑一轮（写探针必然产生增量）验证游标照走。
- [ ] **4.3 /health 与 /status 正常**：health 三项 ok:true；status 的 `rawLines`/`rawEchoes`
  与 4.1 手数的行数对得上。
- [ ] **4.4 对账脚本对接点**：仓内 `service/deploy/check.mjs` **已入仓（R6）**（施工稿批 B 验收行提到它，
  属部署期工具，尚未入仓）——
  - 若已入仓：按其口径跑一遍，对账零差异；
  - 尚未入仓（现状）：用 2.1 的 acceptance.mjs 复跑一轮全绿 + 4.1/4.2 手数行数与游标推进顶上，
    值班记录里注明「check.mjs 已入仓——对账直接跑 --compare，验收器+手数为兜底」。
- [ ] **4.5 重启复核（可选但推荐）**：停服务再起（同 `<home>`）——token 不变（复用）、
  账从断点继续（旧基线 next 照样拿得到增量）。
- [ ] **4.6 收尾**：结论写进值班记录；「关 DSH 验收」是否成立给一句话结论，追记总账
  （格式见 rollback.md 第 4 节）。

## 5. 回滚触发条件（命中任一 → 按rollback.md执行）

- `/health` 连续两次观察 ok:false，且原因不是「静夜无源」；
- `lines.jsonl` / `echo.jsonl` 行数**变少**或 memory.json 解析失败（账被动过 = 红线）；
- 错误日志超阈值（3.3 口径）且根因 30 分钟内查不清；
- 单例闸 503 连发（有人抢锁 = §0.7 被破坏，先回 inline 保账本单一写者）；
- 服务进程反复僵死/重启循环。

> 回滚动作与数据核对清单见 **service/deploy/rollback.md**（账本格式零变化，§0.8：停服务、
> 宿主回 inline，原样接管，无数据迁移）。

---

## R11 追记（2026-12-02）：全家启动器——run-service.cmd 一次拉服务+壳+自愈

- **13:28 事故的根治**（壳+服务静默双消失，身体离线 5h16m，维护者加饭落空——审计总账 R11 生产事件）：
  service/run-service.cmd 重写为**监督器启动器**——`node supervisor.mjs` 按序拉起 12741（服务）→
  健康门 → 12742（壳+身体托管），任一子进程退出自动重启（5s；连续快退 3 次升级 60s）；
  启动时发现已在役则**不双开**（接管监视：它死了拉起自己的顶上）。
- WMI 逃逸启动法照旧（1.1 的命令原样可用——现在一条命令拉全家）；**停全家 = 停监督进程**（子进程随停）。
- run-shell.cmd 保留作单壳手动启停（头注已注记）；本文件 1.1 的「前台/常驻」两法照旧用于单服务。
- 监督器钉：service/test/supervisor.test.mjs 4 颗（重启+退避升级 / 健康门 / 接管不双开 / stop 停全家）。
- 已知边界：监督器自身无看门狗（监督器死了全家退回无自愈态）——批 F 部署日把「WMI 逃逸 + 计划任务
  拉本脚本」收编为开机自启后，此敞口关闭。

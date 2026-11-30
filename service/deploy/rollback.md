# 回滚预案（服务 → inline，账本原样接管）

> R5 验收准备件。依据：docs/G2-服务层-施工稿.md §0.8（账本格式零变化：G-2 不改任何文件格式——
> 回滚成本 = 停服务、adapter 回 inline，账本原样）与 §0.7（单实例：inline 与 service 不许同
> dataDir 同跑）；触发条件见 service/deploy/OVERNIGHT.md 第 5 节。
>
> 本文用 `<home>` 指服务账本的家目录、`<dataDir>` 指 `<home>/.dsh-remember`、`<仓根>` 指本仓
> 检出根——不写任何含用户名的真路径。执行人：维护者。

---

## 1. 停服务（close/kill 方式与锁文件确认）

- [ ] **1.1 优先优雅停**（干净停机会自动摘锁，server.mjs 的 close：锁是自己的就摘，
  防自己的残锁堵下一扇门）：
  - 前台跑的：那个窗口里 **Ctrl+C**；
  - 常驻跑的（OVERNIGHT.md 1.1 记了 pid）：`Stop-Process -Id <服务pid>`（先 SIGINT 级的温和停；
    node on Windows 对 SIGTERM 无差，Stop-Process 即终止，锁靠 1.2 兜底确认）。
- [ ] **1.2 锁文件确认**：`<dataDir>/instance.lock`
  - 优雅停后应当**不在**；还在 → 看内容里的 pid：
    - `Get-Process -Id <pid>` 报找不到 = 死进程的陈旧锁——可手删（`Remove-Item <dataDir>\instance.lock`），
      或留着：inline 启动按 D4 语义会接管陈旧锁；
    - pid 还活着 = 还有实例在跑（多半是旧服务或 DSH 没关）——**先停它，别删活锁**。
- [ ] **1.3 确认端口已放**：`netstat -ano | findstr :12741` 无输出。
- [ ] **1.4 强杀兜底**（服务僵死时）：`netstat -ano | findstr :12741` 拿 pid → `taskkill /F /PID <pid>`，
  然后按 1.2 处置锁文件（强杀后锁必残留，按陈旧锁口径办）。

## 2. inline 恢复（宿主重载即回，无数据迁移）

- [ ] **2.1 宿主插件回 inline**：dsh-remember 插件配置改回 `mode:'inline'`（或删掉 mode 走默认
  inline）→ **重载/重启插件**（mode 是 apply 期定值：改配置热更无效，重载才生效，见
  service/README.md「mode 部署口径」）；原本就是「整个关 DSH」的，直接重启宿主即可。
- [ ] **2.2 顺序别反**：先停服务（第 1 节），再回 inline——inline 后启动会按 D4 语义接管锁，
  先回 inline 会出现一段「inline 已接管、服务还在答」的窗口（服务在下一请求起 503 让位，
  账不会坏，但没理由留这个窗口）。
- [ ] **2.3 接管确认**：宿主面板上九工具恢复应答（remember 写一条、recall 翻得到）；
  `<dataDir>/instance.lock` 的 pid = 宿主/插件进程。
- [ ] **2.4 数据迁移**：**无**。账本格式零变化（§0.8）——memory.json / lines.jsonl / echo.jsonl /
  vikarma.jsonl / emotion.jsonl 与游标文件原样，inline 直接接管同一本账。

## 3. 数据核对清单（回滚后第一时间）

- [ ] **3.1 账本前缀校验——memory.json 可解析**：

  ```powershell
  node -e "const m=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));console.log('nodes=',Array.isArray(m)?m.length:(m.nodes?.length??'看结构'))" <dataDir>\memory.json
  ```

  解析失败 = 账本体被写过（红线，立即按 4.3 记账并保留现场）。
- [ ] **3.2 行数对账**：`lines.jsonl` / `echo.jsonl` 行数 ≥ OVERNIGHT.md 2.2 的基线（只增不减）；
  `/status`（回 inline 后走宿主面板）或文件手数核对 rawLines/rawEchoes 口径一致。
- [ ] **3.3 验收探针残留检查**：宿主九工具里 `recall q=验收探针`——应为空（OVERNIGHT.md 2.1 带
  --cleanup 跑过的话）；有残留 → 对每条 `forget mode:'seal'` 按住（清理语义同 acceptance.mjs：
  账还在、不再现行；没有删除原语，「淡不等于删」是账本公理）。
- [ ] **3.4 完整性复跑**：条件允许时再跑一轮验收器打临时 home 或重启后的服务（--selftest 形态）
  确认工具链本身无恙——回滚验收的是「账本无损、功能回到 inline」，不是「服务修好了」。

## 4. 联系点/记录要求

- **联系点**：维护者本人（本仓唯一拍板人）；找 lead 通道追账。不在预案里写任何真名/号码。
- **总账追记格式**（对齐 docs/审计/审计总账.md「只增不改、状态流转用新行追记」的族规，
  一行式，写清四样）：

  ```
  - <日期> | R5-关DSH验收（跑一晚/回滚） | <结果：PASS / FAIL→回滚→inline 恢复成功> | <证据：验收器输出要点 / 行数对账数 / service.log 关键行；触发回滚的写明命中 OVERNIGHT.md 第 5 节哪一条>
  ```

- **值班记录另存**：`/events` 基线 next、rawLines/rawEchoes、早晚行数、错误日志计数——
  这些是 §0.6「隔夜后 lines/echo 只增、游标推进、/status 正常」的对账证据链，随总账追记行
  一并给出处。
- **不重写历史**：回滚不影响已写账本行（包括验收探针被按住的那些）——账照长，真相照走。


## 启动方式（R6 三迭代）
   > WMI 作业逃逸法（宿主重启不连坐——宿主作业对象带 KILL_ON_CLOSE，start 系全部连坐；WMI 创建的进程挂 WmiPrvSE 名下天然在作业外）：powershell -Command "Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'cmd /c "E:\大肥鱼\shihai\service\run-service.cmd"' }"
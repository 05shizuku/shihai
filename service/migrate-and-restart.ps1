# migrate-and-restart.ps1 —— 数据家迁移 + 家族重启（R11 批 F：维护者「数据放 E:\大肥鱼\数据，别堆系统盘」）。
# 流程：停家族（监督器+子进程）→ robocopy 五套数据（C:\<home>\.dsh → E:\大肥鱼\数据\home）
# → 校验（关键文件在场+大小一致）→ WMI 重启家族（新环境变量：SHIHAI_HOME 指数据家）。
# 纪律：**拷贝后切换**——旧家原样留作回滚（环境变量改回去+重启即回旧家，数据零丢失）。
# 前置：先关闭 DSH（否则 DSH 侧桥与壳侧桥双开抢 WS）。

$ErrorActionPreference = 'Continue'
$dataHome = 'E:\大肥鱼\数据'
$shihaiHome = Join-Path $dataHome 'home'
$srcRoot$srcRoot = Join-Path $env:USERPROFILE '.dsh'

Write-Host '=== 1. 停家族（监督器 + 12741/12742 子进程）==='
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'supervisor\.mjs' } |
  ForEach-Object { Write-Host "  杀监督器 pid=$($_.ProcessId)"; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-NetTCPConnection -LocalPort 12741,12742 -State Listen -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique |
  ForEach-Object { Write-Host "  杀子进程 pid=$_"; Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 3

Write-Host '=== 2. robocopy 五套（/XF instance.lock——锁在新家重新认领）==='
$moves = @(
  @{ src = Join-Path $srcRoot '.dsh-remember';   dst = Join-Path $shihaiHome '.dsh-remember' },
  @{ src = Join-Path $srcRoot 'shihai-shell';    dst = Join-Path $shihaiHome 'shihai-shell' },
  @{ src = Join-Path $srcRoot '.dsh-body';       dst = Join-Path $shihaiHome '.dsh-body' },
  @{ src = Join-Path $srcRoot '.dsh-qq-bridge';  dst = Join-Path $shihaiHome '.dsh-qq-bridge' }
)
foreach ($m in $moves) {
  Write-Host "  robocopy $($m.src) -> $($m.dst)"
  robocopy $m.src $m.dst /E /XF instance.lock /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { Write-Host "  !! robocopy 失败（code=$LASTEXITCODE）——中止，旧家未动"; exit 1 }
}
# 钱包账（加饭连续性——她 lastSeenBalance 的源）
Copy-Item (Join-Path $srcRoot '.dshw-usage.json') (Join-Path $shihaiHome '.dshw-usage.json') -Force
Write-Host '  钱包账已复制（.dshw-usage.json——加饭连续性）'

Write-Host '=== 3. 校验（关键文件在场 + 大小一致）==='
$checks = @(
  @{ dst = Join-Path $shihaiHome '.dsh-remember\memory.json';  src = Join-Path $srcRoot '.dsh-remember\memory.json' },
  @{ dst = Join-Path $shihaiHome '.dsh-remember\service-token.json'; src = Join-Path $srcRoot '.dsh-remember\service-token.json' },
  @{ dst = Join-Path $shihaiHome 'shihai-shell\config.json';   src = Join-Path $srcRoot 'shihai-shell\config.json' },
  @{ dst = Join-Path $shihaiHome '.dsh-body\state.json';       src = Join-Path $srcRoot '.dsh-body\state.json' },
  @{ dst = Join-Path $shihaiHome '.dsh-qq-bridge\config.json'; src = Join-Path $srcRoot '.dsh-qq-bridge\config.json' },
  @{ dst = Join-Path $shihaiHome '.dshw-usage.json';           src = Join-Path $srcRoot '.dshw-usage.json' }
)
$failed = 0
foreach ($c in $checks) {
  $okDst = Test-Path $c.dst
  $same = $okDst -and (Test-Path $c.src) -and ((Get-Item $c.dst).Length -eq (Get-Item $c.src).Length)
  $mark = if ($same) { 'OK ' } else { '!! ' }
  Write-Host ("  {0}{1}" -f $mark, $c.dst)
  if (-not $same) { $failed++ }
}
if ($failed -gt 0) { Write-Host "!! 校验 $failed 项不过——中止（旧家未动，可排查后重跑）"; exit 1 }

Write-Host '=== 4. WMI 重启家族（新环境：SHIHAI_HOME 指数据家 + 桥壳侧托管）==='
Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'cmd /c "E:\大肥鱼\shihai\service\run-service.cmd"' } | Out-Null
Start-Sleep -Seconds 15
Write-Host '=== 5. 验证（端口 + 监督器日志）==='
Get-NetTCPConnection -LocalPort 12741,12742 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Host ("  LISTENING {0} (pid {1})" -f $_.LocalPort, $_.OwningProcess) }
Get-Content 'E:\大肥鱼\shihai\service\supervisor-stdout.log' -Tail 4
Write-Host '=== 迁移完成。旧家（C:\<home>\.dsh 的四套）原样保留 = 回滚点；稳定一周后可手动清。==='

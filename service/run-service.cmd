@echo off
cd /d %~dp0
rem R11 全家启动器：本脚本只拉监督进程（supervisor.mjs），监督进程按序拉起
rem   ① 识海服务(12741) -> 健康门 -> ② 壳(12742+身体托管)
rem 并在任一子进程退出后自动重启（5s；连续快退 3 次升级 60s）；启动时发现已在役则不双开（接管监视）。
rem 启动法 = OVERNIGHT.md 1.1 WMI 作业逃逸法（宿主/会话死亡不连坐——13:28 停摆事故的根治）。
rem 停全家 = 先停本监督进程再停子进程（子进程退出后监督器会重启，直接杀监督器即可）。
set "DSH_HOME="
set "SHIHAI_HOME="
node supervisor.mjs > supervisor-stdout.log 2>&1
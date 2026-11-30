@echo off
cd /d %~dp0
rem R6 批 A：壳进程启动脚本。启动纪律同 service/deploy/OVERNIGHT.md 1.1——
rem 「宿主重启不连坐」用 WMI 作业逃逸法或独立最小化窗口拉起（宿主作业对象带 KILL_ON_CLOSE，
rem start 系全部连坐；WMI 创建的进程挂 WmiPrvSE 名下天然在作业外）。
rem 壳数据住 <home>/shihai-shell/（家 = SHIHAI_HOME ?? DSH_HOME ?? ~/.dsh）；
rem 凭证 fail-closed：<home>/shihai-shell/credentials.json（0600）不在 = 拒启打真话。
node server.mjs > shell-stdout.log 2>&1

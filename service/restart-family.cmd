@echo off
rem R11: restart the supervised shihai family (service 12741 + shell 12742 + bridge-host).
rem USE CASE: after closing DSH for the shell-only test window - the shell child then mounts
rem the QQ bridge (SHIHAI_BRIDGE_HOME) and QQ goes live shell-side.
rem Safe to run any time the family needs a restart; the supervisor adopts/restarts cleanly.
rem NOTE: keep this file ASCII-only (cmd.exe parses batch files in the ANSI codepage).
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'supervisor\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'shihai\\shell\\server\.mjs|shihai\\service\\server\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
timeout /t 3 /nobreak >nul
powershell -NoProfile -Command "Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'cmd /c \"E:\大肥鱼\shihai\service\run-service.cmd\"' } | Out-Null"
echo family restart requested - check service\supervisor-stdout.log

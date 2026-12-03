@echo off
rem R11: restart the supervised shihai family (service 12741 + shell 12742 + bridge-host).
rem USE CASE: after closing DSH for the shell-only test window - the shell child then mounts
rem the QQ bridge (SHIHAI_BRIDGE_HOME) and QQ goes live shell-side.
rem Kill strategy: the supervisor by command line + the children BY PORT (the child command
rem lines are bare "node server.mjs" - the cwd is not in the command line, so port-kill is
rem the only reliable match).
rem NOTE: keep this file ASCII-only (cmd.exe parses batch files in the ANSI codepage).
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'supervisor\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 12741,12742 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"
timeout /t 3 /nobreak >nul
powershell -NoProfile -Command "Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ('cmd /c \"\"' + $PSScriptRoot + '\run-service.cmd\"\"') } | Out-Null"
echo family restart requested - check service\supervisor-stdout.log

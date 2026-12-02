@echo off
cd /d %~dp0
rem R9 ????? v2 ??????? tick ? v2 ?????%USERPROFILE% ??????????
rem R11: family launcher = ..\service\run-service.cmd (service+shell+auto-heal). This script stays for manual single-shell start/stop.
set "SHIHAI_BODY_HOME=%USERPROFILE%\.dsh\.dsh-body"
node server.mjs > shell-out.log 2>&1
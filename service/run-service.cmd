@echo off
title Shihai Supervisor - svc12741 + shell12742 + bridge
cd /d %~dp0
rem R11 family launcher: this console shows the supervisor's live status (start/restart/heartbeat).
rem The supervisor dual-writes its log to supervisor-stdout.log (post-mortem) AND this console.
rem Children's verbose logs: service-stdout.log / shell-out.log (same dir family).
rem Start method = OVERNIGHT.md 1.1 WMI job-escape (survives host/session death).
rem Stop family = close this window's node (or taskkill the supervisor process).
rem NOTE: keep this file ASCII-only (cmd.exe parses batch files in the ANSI codepage).
rem TIP: avoid clicking/selecting text inside this console - QuickEdit pauses output; press Enter to resume.
set "DSH_HOME="
set "SHIHAI_HOME="
node supervisor.mjs

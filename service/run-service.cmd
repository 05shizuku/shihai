@echo off
cd /d %~dp0
rem R11 family launcher: this script only starts the supervisor (supervisor.mjs), which starts
rem   (1) shihai service (12741) -> health gate -> (2) shell (12742 + body-host)
rem and auto-restarts any child that exits (5s delay; 3 consecutive fast-exits escalate to 60s).
rem Instances already healthy at startup are adopted (monitored, not double-started).
rem Start method = OVERNIGHT.md 1.1 WMI job-escape (survives host/session death - root fix
rem for the 13:28 outage). Stop family = stop this supervisor process.
rem NOTE: keep this file ASCII-only - cmd.exe parses batch files in the ANSI codepage.
set "DSH_HOME="
set "SHIHAI_HOME="
node supervisor.mjs > supervisor-stdout.log 2>&1
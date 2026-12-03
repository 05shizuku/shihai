@echo off
rem R11: migrate the shihai data home to E:\da fei yu\shu ju (off the system drive) and restart
rem the supervised family. Run this AFTER closing DSH (otherwise the DSH-side bridge and the
rem shell-side bridge would fight over the OneBot WS).
rem The real logic lives in migrate-and-restart.ps1 (Unicode-safe; this wrapper stays ASCII
rem because cmd.exe parses batch files in the ANSI codepage).
rem Rollback: set SHIHAI_DATA_HOME to any other path (or edit supervisor.mjs default) and
rem re-run this script - the old home under the user profile .dsh dir is left untouched.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0migrate-and-restart.ps1"
pause

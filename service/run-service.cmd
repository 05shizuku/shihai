@echo off
cd /d %~dp0
node server.mjs > service-stdout.log 2>&1
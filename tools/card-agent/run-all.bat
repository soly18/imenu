@echo off
cd /d "%~dp0"
set PATH=%~dp0node;%PATH%
node agent.js agent.all.config.json
pause

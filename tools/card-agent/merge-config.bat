@echo off
cd /d "%~dp0"
set PATH=%~dp0node;%PATH%
node merge-config.js agent.config.json agent.pax.config.json
pause

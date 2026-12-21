@echo off
rem Starts the print relay and restarts it if it ever stops. Put a shortcut to this file in the Startup folder (Win+R, shell:startup).
cd /d "%~dp0"
:loop
node imenu-relay.js
timeout /t 5 /nobreak >nul
goto loop

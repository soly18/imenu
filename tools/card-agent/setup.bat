@echo off
cd /d "%~dp0"
echo This downloads 64-bit Node.js 20 (about 30 MB) from nodejs.org into this folder,
echo and then the koffi package from npm. Nothing is installed system-wide.
set /p OK=Continue? (y/n): 
if /i not "%OK%"=="y" exit /b
if not exist node\node.exe powershell -NoProfile -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest https://nodejs.org/dist/v20.20.2/node-v20.20.2-win-x64.zip -OutFile node.zip; Expand-Archive node.zip -DestinationPath . -Force; Rename-Item node-v20.20.2-win-x64 node; Remove-Item node.zip"
set PATH=%~dp0node;%PATH%
node -p "'node arch: ' + process.arch"
call npm install koffi
echo.
echo Done. Edit agent.config.json, then run run.bat
pause

@echo off
setlocal
set "XDG_CONFIG_HOME=%TEMP%\diary-cf-tools\config"
set "WRANGLER_LOG_PATH=%TEMP%\diary-cf-tools\logs"
set "WRANGLER_SEND_METRICS=false"
set "WRANGLER_HIDE_BANNER=true"
cd /d "%TEMP%\diary-cf-tools"
echo Choose a private setup code of at least 16 characters. Type it when prompted.
echo Use the same code to create your diary on the website.
call node_modules\.bin\wrangler.cmd secret put SETUP_CODE --name shared-story-diary
if not errorlevel 1 start "" "https://shared-story-diary.paperleaf-1f3d8a92.workers.dev/"
pause

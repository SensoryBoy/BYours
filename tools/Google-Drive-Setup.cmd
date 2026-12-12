@echo off
setlocal
set "XDG_CONFIG_HOME=%TEMP%\diary-cf-tools\config"
set "WRANGLER_LOG_PATH=%TEMP%\diary-cf-tools\logs"
set "WRANGLER_SEND_METRICS=false"
set "WRANGLER_HIDE_BANNER=true"
cd /d "%TEMP%\diary-cf-tools" || exit /b 1
echo Google OAuth client type: Web application
echo Authorized redirect URI:
echo https://shared-story-diary.paperleaf-1f3d8a92.workers.dev/api/drive/callback
echo.
echo Step 1 of 2: Paste your Google Client ID at the prompt.
call node_modules\.bin\wrangler.cmd secret put GOOGLE_CLIENT_ID --name shared-story-diary
if errorlevel 1 goto failed
echo Step 2 of 2: Paste your Google Client Secret at the prompt.
call node_modules\.bin\wrangler.cmd secret put GOOGLE_CLIENT_SECRET --name shared-story-diary
if errorlevel 1 goto failed
echo Sign in as the diary owner and select Google Drive.
start "" "https://shared-story-diary.paperleaf-1f3d8a92.workers.dev/"
exit /b 0
:failed
echo Setup incomplete. If your Cloudflare login expired, run Cloudflare-Login.cmd and try again.
pause

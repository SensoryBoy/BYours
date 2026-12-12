@echo off
setlocal
set "XDG_CONFIG_HOME=%TEMP%\diary-cf-tools\config"
set "WRANGLER_LOG_PATH=%TEMP%\diary-cf-tools\logs"
set "WRANGLER_SEND_METRICS=false"
set "WRANGLER_HIDE_BANNER=true"
call "%TEMP%\diary-cf-tools\node_modules\.bin\wrangler.cmd" login --device --scopes account:read user:read workers_scripts:write d1:write
pause

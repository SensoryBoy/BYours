@echo off
setlocal
cd /d "%~dp0"
echo BYours v0.3.0 - Test site only
echo Enter a NEW setup code of at least 16 characters in the hidden prompt.
echo Keep it for the first registration. Do not use your production password.
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $OutputEncoding=[Text.UTF8Encoding]::new($false); $s=Read-Host 'Test setup code (16+ characters, press Enter)' -AsSecureString; if (!$s -or $s.Length -lt 16) {Write-Host 'Code too short or cancelled. Nothing sent.'; exit 1}; $credential=[PSCredential]::new('staging',$s); $credential.GetNetworkCredential().Password | node tools/staging.mjs setup; exit $LASTEXITCODE"
if errorlevel 1 goto failed
start "" "https://byours-staging.paperleaf-1f3d8a92.workers.dev/"
exit /b 0
:failed
echo Setup did not finish. Check the Wrangler message above.
pause

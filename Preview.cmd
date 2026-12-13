@echo off
cd /d "%~dp0"
echo BYours v0.2.1 - http://127.0.0.1:4282/
echo Local preview only. Data is stored in this version's .data folder.
node server/local.mjs --port 4282
pause

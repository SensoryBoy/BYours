@echo off
cd /d "%~dp0"
echo BYours v0.4.0 - http://127.0.0.1:4285/
echo Local preview only. Data is stored in this version's .data folder.
node server/local.mjs --port 4285
pause

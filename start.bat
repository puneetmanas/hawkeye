@echo off
cd /d "%~dp0"
echo Starting Hawkeye at http://127.0.0.1:4174
echo Close this window to stop it.
start "" "http://127.0.0.1:4174"
node server.js

@echo off
rem Opens KeyPath on http://localhost:8765 so the browser allows the MIDI keyboard and microphone.
cd /d "%~dp0"
where python >nul 2>nul && (
  start "KeyPath server - close this window to stop" python -m http.server 8765
  goto open
)
where py >nul 2>nul && (
  start "KeyPath server - close this window to stop" py -m http.server 8765
  goto open
)
echo Python was not found, so KeyPath opens straight from the file instead.
start "" "%~dp0index.html"
goto :eof
:open
timeout /t 2 /nobreak >nul
start "" http://localhost:8765/

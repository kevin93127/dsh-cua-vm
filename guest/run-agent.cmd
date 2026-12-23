@echo off
set "ROOT=C:\cua-vm"
:loop
"%ROOT%\node.exe" "%ROOT%\agent.mjs" >> "%ROOT%\agent-console.log" 2>&1
timeout /t 3 /nobreak >nul
goto loop

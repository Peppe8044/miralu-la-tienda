@echo off
rem Abre la muestra local de Miralu con datos inventados. Necesita Node 22 o superior.
chcp 65001 >nul
cd /d "%~dp0"
start "" /min cmd /c "timeout /t 4 >nul & start http://127.0.0.1:4180/"
node scripts\demo.mjs
pause

@echo off
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0scripts\desktop-console.ps1" -Action start %*
if errorlevel 1 pause

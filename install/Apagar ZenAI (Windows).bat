@echo off
chcp 65001 >nul
title Apagar ZenAI
taskkill /IM "ZenAI.exe" /F >nul 2>&1
taskkill /IM "ollama app.exe" /F >nul 2>&1
taskkill /IM "ollama.exe" /F >nul 2>&1
echo.
echo   ZenAI apagado. Ya no gasta bateria.
echo.
pause

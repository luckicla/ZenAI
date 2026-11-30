@echo off
chcp 65001 >nul
title Apagar ZenAI
rem Version (el flujo de publicacion sustituye el marcador; sin sustituir = desarrollo)
set "ZENAI_VERSION=__ZENAI_VERSION__"
if "%ZENAI_VERSION:~0,7%"=="__ZENAI" set "ZENAI_VERSION=desarrollo"
taskkill /IM "ZenAI.exe" /F >nul 2>&1
taskkill /IM "ollama app.exe" /F >nul 2>&1
taskkill /IM "ollama.exe" /F >nul 2>&1
echo.
echo   ZenAI %ZENAI_VERSION% apagado. Ya no gasta bateria.
echo.
pause

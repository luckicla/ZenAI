@echo off
chcp 65001 >nul
title Instalar ZenAI
rem Version (el flujo de publicacion sustituye el marcador; sin sustituir = desarrollo)
set "ZENAI_VERSION=__ZENAI_VERSION__"
if "%ZENAI_VERSION:~0,7%"=="__ZENAI" set "ZENAI_VERSION=desarrollo"
echo ZenAI (version %ZENAI_VERSION%)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1"
if errorlevel 1 pause

@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
title SWB - Local
if exist "手机连接\手机设置.json" start "" pythonw.exe -B -X utf8 pocket_gateway.py
python -X utf8 -B server.py
if errorlevel 1 pause


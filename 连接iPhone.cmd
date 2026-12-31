@echo off
setlocal
cd /d "%~dp0"
start "" pythonw.exe -B -X utf8 pocket_gateway.py --open

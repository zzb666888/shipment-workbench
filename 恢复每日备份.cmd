@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
title SWB - Restore
python -X utf8 -B restore_ledger.py
pause

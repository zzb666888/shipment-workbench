@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
echo 请右键以管理员身份运行。仅配置专用网络和已连接的 NetBird 网卡。
set "PWSH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
if not exist "%PWSH%" set "PWSH=pwsh.exe"
"%PWSH%" -NoProfile -File "%~dp0setup_phone.ps1"
if errorlevel 1 goto failed
echo 完成后请等待 30 秒，再在工作台中选择「数据管理」连接手机。
:failed
pause

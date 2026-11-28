@echo off
setlocal
chcp 65001 >nul
title Carrier Admin Console (127.0.0.1:9112)
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js not found in PATH. Please install Node.js 18+.
    pause
    exit /b 1
)

netstat -ano | findstr /R /C:":9112 .*LISTENING" >nul 2>nul
if not errorlevel 1 (
    echo [INFO] Port 9112 is already running. Opening http://127.0.0.1:9112 ...
    start "" "http://127.0.0.1:9112"
    exit /b 0
)

start "" /b node -e "const http=require('http'),{exec}=require('child_process');(function p(n){if(n>30)return;const r=http.get('http://127.0.0.1:9112/api/admin/healthz',res=>{if(res.statusCode===200)exec('start \"\" \"http://127.0.0.1:9112\"');else setTimeout(()=>p(n+1),300);});r.on('error',()=>setTimeout(()=>p(n+1),300));})(0);"

node src\admin\server.js
pause

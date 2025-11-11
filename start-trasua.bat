@echo off
REM ----------------------------------------
REM 1. Chuyển vào thư mục dự án Node.js
cd /d C:\Workspace\trasua_pos

REM ----------------------------------------
REM 2. Chạy server Node.js trong cửa sổ mới
start cmd /k "node server.js"

REM ----------------------------------------
REM 3. Chờ 2 giây để server khởi động
timeout /t 2 /nobreak >nul

REM ----------------------------------------
REM 4. Mở menu.html trên máy tính
start "" "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" "http://localhost:3000/"


REM ----------------------------------------
REM 5. Chạy ngrok tạo link public trong cửa sổ mới
start cmd /k "C:\ngrok\ngrok.exe http 3000"

echo Server va ngrok da chay.
echo Truy cap menu tren may tinh hoac dung đien thoai truy cap link ngrok.
pause

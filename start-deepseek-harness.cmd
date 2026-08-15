@echo off
cd /d "%~dp0"
if not exist node_modules\electron\dist\electron.exe (
  echo First run: installing Electron, please wait...
  set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  call npm install --save-dev electron --registry=https://registry.npmmirror.com --no-audit --no-fund
  if errorlevel 1 (
    echo Install failed. Please run: npm install --save-dev electron
    pause
    exit /b 1
  )
)
npm start

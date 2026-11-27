@echo off
chcp 65001 >nul
title Local Browser MCP 一键安装向导
echo ====================================================
echo   Local Browser MCP - 一键可视化安装与挂载向导
echo ====================================================
echo.
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [提示] 检测到当前电脑尚未安装 Node.js。
  echo 正在为你打开 Node.js 官网下载页，请安装 LTS 版本后重新双击本文件。
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)
echo 正在启动本地可视化安装向导，浏览器即将自动打开...
echo （关闭此窗口即可退出向导）
echo.
npx -y local-browser-mcp@latest ui
if %errorlevel% neq 0 (
  echo.
  echo [出错] 启动失败，请检查网络连接后重试。
  pause
)

@echo off
chcp 65001 >nul
title Local Browser MCP — Gemini 远控总控网关
echo ============================================================
echo   Local Browser MCP v0.7.0 — Web/Mobile Gemini 远控总控网关
echo   控制权反转：让网页版/手机 Gemini 直接调度你本机干活
echo ============================================================
echo.
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [提示] 未检测到 Node.js，请先安装 Node.js LTS：https://nodejs.org/
  pause
  exit /b 1
)
set "WORKDIR=%CD%"
echo [工作区沙盒] %WORKDIR%
echo [挂载路由]   /browser/mcp (本机真实浏览器)  +  /agent/mcp (本地文件/命令/Codex/Claude异步调度)
echo [安全鉴权]   内置 OAuth 2.1 (PKCE S256 + 本地口令确认页)
echo.
echo 下方会打印「OAuth local consent passcode」本地授权口令。
echo 如需公网 HTTPS 暴露给 https://gemini.google.com/devmode ：
echo   - 方式 1（Tailscale Funnel）：另开窗口运行  tailscale funnel 8765
echo   - 方式 2（Cloudflare Tunnel）：另开窗口运行 cloudflared tunnel --url http://127.0.0.1:8765
echo.
npx -y local-browser-mcp@latest gateway --enable-agent --workspace "%WORKDIR%" --port 8765 --auth oauth
if %errorlevel% neq 0 (
  echo.
  echo [出错] 网关启动失败，请检查端口 8765 是否被占用。
  pause
)

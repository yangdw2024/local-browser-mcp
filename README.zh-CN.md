# local-browser-mcp

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/yangdw2024/local-browser-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/yangdw2024/local-browser-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/local-browser-mcp.svg)](https://www.npmjs.com/package/local-browser-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**小白零终端、自动探索本机浏览器的通用 MCP 插件 & DSH 原生插件包** —— 让 **DSH、Codex、Antigravity、豆包 / Trae、Claude、Cursor** 直接连接你电脑里真实的 **Chrome / Edge / Brave** 浏览器。

支持 **自动发现本机所有浏览器与登录账号**、在 **DSH「设置 → 本地浏览器」面板** 或 **可视化向导** 中一键切换、直连正在使用的 Chrome/Edge 136+ 日常窗口（无需关窗重登）、绕过 **Cloudflare 403** 并使用校园网/机构订阅权限直接下载文献 **PDF 与 Supporting Information (SI)**。

![架构图](./docs/preview.svg)

---

## 小白零终端 · 最简上手（不用手动改任何配置文件！）

### 方式一：DeepSeek Harness (DSH) 用户 —— 自带内置设置面板
1. 直接在 DSH 对话框里说：**「帮我安装并启用插件 `local-browser-mcp`」**（或在插件管理中安装 `local-browser-mcp`）。
2. 安装后即可直接在 DSH 的 **设置 → 本地浏览器**（或 **插件管理 → local-browser-mcp**）里看到自动扫描出的 **Chrome / Edge / Brave 及各个账号**，随时点选切换、复制直连调试页或启动专属窗口，**无需重启 DSH 立即生效**！

### 方式二：其他所有 AI Agent（Codex / Antigravity / 豆包 Trae / Claude / Cursor）—— 双击网页向导
- **Windows 用户**：前往 [GitHub Releases](https://github.com/yangdw2024/local-browser-mcp/releases/latest) 下载 **`一键安装配置.cmd`**，**直接双击运行**。
- **macOS 用户**：前往 [GitHub Releases](https://github.com/yangdw2024/local-browser-mcp/releases/latest) 下载 **`install-macos.command`**，**双击运行**。
- **（或者在终端运行一句）**：
  ```bash
  npx -y local-browser-mcp ui
  ```

在弹出的中文可视化向导页里只需点两下：
1. 在第 1 步看到自动扫描出来的 Chrome / Edge / Brave 及其账号，点击切换你要用的浏览器（支持点 **「启动专属窗口」**，或在日常浏览器打开 `chrome://inspect/#remote-debugging` / `edge://inspect/#remote-debugging` 勾选一次直接连接）。
2. 在第 2 步点 **「一键全部启用已勾选」**，自动扫描并安全备份/写入 Codex、Antigravity、Trae / Trae CN（豆包 IDE）、Claude、Cursor 的配置。

### 方式三：让任意 AI 代你执行一句自动安装命令
```bash
npx -y local-browser-mcp install
# 一键卸载还原：
npx -y local-browser-mcp uninstall
```

---

## 核心特性

- **自动探索浏览器与账号**：自动扫描本机已安装的 Chrome / Edge / Brave、各浏览器内的用户配置文件（名称与邮箱）及当前实时调试状态，支持随时通过图形面板或 `browser_select` 工具切换。
- **直连日常 Chrome / Edge 136+**：完美支持 `chrome://inspect/#remote-debugging` / `edge://inspect/#remote-debugging` 的 `DevToolsActivePort` 协议，不关日常窗口直接复用已有登录态。
- **Cloudflare 人机验证协同**：中英文验证页（`Just a moment...` / `请稍候…`）自动识别，`browser_wait_for_human` 自动置顶标签页等待你点一下滑块后继续。
- **文献 PDF / SI 鉴权下载 + 原生下载兜底**：优先通过真实页面 `fetch` 携带 Cookie/指纹下载；遇到跨域 CDN 防盗链时自动切换浏览器原生 CDP 下载通道落盘。
- **零额外浏览器下载**：直接用你本机已有的 Chrome / Edge / Brave，无需下载 300MB+ 的 Playwright 浏览器内核。

---

## 提供的 19 个 MCP 工具

| 工具名 | 功能说明 |
|---|---|
| `browser_status` | 查看连接状态、当前偏好浏览器、版本与标签页数 |
| `browser_discover` | 自动探索本机所有已安装的浏览器（Chrome/Edge/Brave）、调试状态与账号列表 |
| `browser_select` | 切换偏好浏览器（`auto` / `chrome` / `edge` / `brave` / `chromium`）与账号配置，立即生效 |
| `browser_tabs` | 列出当前打开的所有标签页（`tab_id`、`title`、`url`） |
| `browser_navigate` | 打开指定网页，自动检测中英文 Cloudflare / 人机验证 |
| `browser_snapshot` | 提取精简的可见与可交互 DOM 快照（带 `ref` 编号与坐标框） |
| `browser_extract_text` | 提取网页或指定 CSS 选择器内的干净正文文本 |
| `browser_extract_links` | 自动扫描当前页面的 PDF、Supporting Information (SI)、数据集与 DOI 链接 |
| `browser_click` | 按 `ref`、CSS 选择器或坐标点击页面元素 |
| `browser_type` | 向焦点或指定输入框输入文本 |
| `browser_press` | 模拟单键按键（`Enter`、`Tab`、`Escape`、方向键等） |
| `browser_scroll` | 模拟真实鼠标滚轮上下/左右滚动页面 |
| `browser_screenshot` | 截取当前视口或指定区域截图（PNG/JPEG） |
| `browser_download` | **复用真实浏览器登录态与 Cookie 下载 PDF / SI / 数据文件（支持 CDP 原生下载兜底）** |
| `browser_wait_for_human` | 将标签页置顶，等待你手动点完 Cloudflare 滑块或 SSO 登录后自动继续 |
| `browser_evaluate` | 在页面上下文中执行 JS 表达式（支持 `async/await`） |
| `browser_console` | 读取页面控制台日志与报错 |
| `browser_network` | 查看近期网络请求（方便定位真实 PDF/SI 下载直链） |
| `browser_close_tab` | 关闭指定或当前标签页 |

---

<details>
<summary><b>进阶：命令行与手动配置参考</b></summary>

```bash
local-browser-mcp ui        [--port 0] [--cdp-url http://127.0.0.1:9222]
local-browser-mcp select    [--channel auto|chrome|edge|brave] [--profile-dir "Profile 18"] [--download-dir <dir>]
local-browser-mcp install   [--clients codex,cursor] [--all] [--dry-run]
local-browser-mcp uninstall [--clients codex,cursor] [--dry-run]
local-browser-mcp launch    [--channel chrome|edge|brave] [--port 9222]
local-browser-mcp doctor    [--cdp-url http://127.0.0.1:9222]
local-browser-mcp serve     [--cdp-url <url>] [--auto-launch] [--channel <name>] [--download-dir <dir>] [--http --port 3845]
local-browser-mcp setup     [--client dsh|codex|antigravity|doubao|trae|claude-code|claude-desktop|cursor|all]
```

</details>

---

## 安全说明

- 可视化向导与 CDP 均仅监听 `127.0.0.1`（本机回环地址），向导页内置随机 CSRF Token 与 Host 头校验，DSH 路由仅放行本机回环与 `dsh-app://` 来源。
- 浏览器偏好配置保存在 `~/.local-browser-mcp/config.json`。

---

## 开源协议

MIT © [yangdw2024](https://github.com/yangdw2024)

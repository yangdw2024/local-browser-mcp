# local-browser-mcp

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/local-browser-mcp.svg)](https://www.npmjs.com/package/local-browser-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**小白零终端、一键可视化挂载的本地真实浏览器 MCP 插件 & DSH 原生插件包** —— 让 **DSH、Codex、Antigravity、豆包 / Trae、Claude、Cursor** 等所有 AI Agent 直接控制你本机真实的 **Chrome / Edge / Brave** 浏览器。

彻底解决 `web_fetch` / 爬虫脚本访问 **RSC、Wiley、ACS、Elsevier、Springer** 等学术网站时频繁 **Cloudflare 403 拦截**、无法复用校园网/机构订阅登录态、无法直链下载文献 PDF / Supporting Information (SI) 的痛点。

![架构图](./docs/preview.svg)

---

## 小白零终端 · 最简上手（不用手动改任何配置文件！）

### 方式一：DeepSeek Harness (DSH) 用户 —— 一句话搞定
本插件自带 DSH 原生插件包，无需开终端，直接在 DSH 对话框里对 AI 说：
> **「帮我安装并启用插件 `local-browser-mcp`」**

（或在 DSH 插件管理面板搜索安装 `local-browser-mcp`）。装完即可直接使用，首次调用会自动拉起本机浏览器。

### 方式二：其他所有 AI Agent（Codex / Antigravity / 豆包 Trae / Claude / Cursor）—— 双击打开网页点一下
- **Windows 用户**：前往 [GitHub Releases](https://github.com/yangdw2024/local-browser-mcp/releases/latest) 下载 **`一键安装配置.cmd`**，**直接双击运行**。
- **macOS 用户**：前往 [GitHub Releases](https://github.com/yangdw2024/local-browser-mcp/releases/latest) 下载 **`install-macos.command`**，**双击运行**。
- **（或者在终端运行一句）**：
  ```bash
  npx -y local-browser-mcp ui
  ```

浏览器会自动弹出中文可视化向导页，只需点两下：
1. 点 **「打开专属浏览器（登录校园网）」** → 在打开的浏览器里登录一次你的校园网 / WebVPN / 学术出版商（登录态永久保留）。
2. 点 **「一键全部启用已勾选」** → 自动扫描你电脑上已安装的 Codex、Antigravity、Trae / Trae CN（豆包 IDE）、Claude、Cursor，**自动备份原配置**并安全写入，重启对应 AI 软件即可生效！

### 方式三：让任意 AI 代你执行一句自动安装命令
```bash
npx -y local-browser-mcp install
```
一键卸载还原：
```bash
npx -y local-browser-mcp uninstall
```

---

## 核心特性

- **真实浏览器指纹 & 持久登录态**：直接用你电脑已有的 Chrome / Edge / Brave（无需额外下载几百 MB 的浏览器），保留真实 TLS 指纹、Cookie 与校园网/机构订阅权限。
- **Cloudflare 人机验证协同**：`browser_navigate` 自动识别 Cloudflare / Turnstile 验证页；调用 `browser_wait_for_human` 会把标签页置顶，你点一下滑块后 AI 自动继续执行。
- **文献 PDF / SI 鉴权直链下载**：`browser_download` 在真实已登录页面的浏览器上下文中执行带 Cookie 的下载并保存到本机，告别 403 与登录重定向页。
- **兼容 Chrome 136+**：默认使用独立持久化配置目录（`~/.local-browser-mcp/profiles/<channel>`），完美绕开新版 Chrome 禁止默认目录开启调试端口的限制，登录态永久保存。

---

## 提供的 16 个 MCP 工具

| 工具名 | 功能说明 |
|---|---|
| `browser_status` | 查看本地浏览器 CDP 连接状态、版本与已打开标签页数 |
| `browser_tabs` | 列出当前打开的所有标签页（`tab_id`、`title`、`url`） |
| `browser_navigate` | 打开指定网页，自动检测是否触发 Cloudflare / 人机验证 |
| `browser_snapshot` | 提取精简的可见与可交互 DOM 快照（带 `ref` 编号与坐标框） |
| `browser_extract_text` | 提取网页或指定 CSS 选择器内的干净正文文本 |
| `browser_click` | 按 `ref`、CSS 选择器或坐标点击页面元素 |
| `browser_type` | 向焦点或指定输入框输入文本 |
| `browser_press` | 模拟单键按键（`Enter`、`Tab`、`Escape`、方向键等） |
| `browser_scroll` | 模拟真实鼠标滚轮上下/左右滚动页面 |
| `browser_screenshot` | 截取当前视口或指定区域截图（PNG/JPEG） |
| `browser_download` | **复用真实浏览器登录态与 Cookie 直接下载 PDF / SI / 数据文件到本机** |
| `browser_wait_for_human` | 将标签页置顶，等待你手动点完 Cloudflare 滑块或 SSO 登录后自动继续 |
| `browser_evaluate` | 在页面上下文中执行 JS 表达式（支持 `async/await`） |
| `browser_console` | 读取页面控制台日志与报错 |
| `browser_network` | 查看近期网络请求（方便定位真实 PDF/SI 下载直链） |
| `browser_close_tab` | 关闭指定或当前标签页 |

---

<details>
<summary><b>进阶：手动配置与命令行参考</b></summary>

### 打印全部客户端手动配置片段
```bash
npx local-browser-mcp setup --client all
```

### HTTP MCP 模式（适合豆包网页端 / 扣子等需要 HTTP 地址的场景）
```bash
npx local-browser-mcp serve --http --port 3845 --auto-launch
# MCP 接口地址：http://127.0.0.1:3845/mcp
```

### 全部 CLI 命令
```bash
local-browser-mcp ui        [--port 0] [--cdp-url http://127.0.0.1:9222]
local-browser-mcp install   [--clients codex,cursor] [--all] [--dry-run]
local-browser-mcp uninstall [--clients codex,cursor] [--dry-run]
local-browser-mcp launch    [--channel chrome|edge|brave] [--port 9222]
local-browser-mcp doctor    [--cdp-url http://127.0.0.1:9222]
local-browser-mcp serve     [--cdp-url <url>] [--auto-launch] [--download-dir <dir>] [--http --port 3845]
local-browser-mcp setup     [--client dsh|codex|antigravity|doubao|trae|claude-code|claude-desktop|cursor|all]
```

</details>

---

## 安全说明

- 可视化向导与 CDP 均仅监听 `127.0.0.1`（本机回环地址），向导页内置随机 CSRF Token 与 Host 头校验。
- 默认使用独立的持久化用户目录（`~/.local-browser-mcp/profiles/<channel>`），由你自主决定把哪些账号登录态共享给 AI。

---

## 开源协议

MIT © [yangdw2024](https://github.com/yangdw2024)

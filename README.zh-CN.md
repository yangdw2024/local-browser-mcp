# local-browser-mcp

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/local-browser-mcp.svg)](https://www.npmjs.com/package/local-browser-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**通用本地真实浏览器 MCP 插件 & DeepSeek Harness (DSH) 原生 Bundle** —— 让 **DSH、Codex、Antigravity、豆包 / Trae、Claude Code、Cursor** 等所有支持 MCP 的 AI Agent，直接通过 Chrome DevTools Protocol (CDP) 控制你本机的真实 **Chrome / Edge / Brave** 浏览器。

专为解决 `web_fetch` / 爬虫脚本访问 **RSC、Wiley、ACS、Elsevier、Springer** 等学术出版商与受 Cloudflare 保护站点时频繁 **403 拦截**、无法复用校园网/机构订阅登录态、无法直链下载文献 PDF / Supporting Information (SI) 的痛点而设计。

![架构图](./docs/preview.svg)

---

## 核心特性

- **真实浏览器指纹 & 持久登录态**：复用你本机已安装的 Chrome / Edge / Brave（无需额外下载几百 MB 的 Playwright 浏览器），完整保留真实 TLS 指纹、Cookie 与校园网/机构订阅权限。
- **Cloudflare 人机验证协同（Human-in-the-loop）**：`browser_navigate` 自动检测 Cloudflare / Turnstile 验证页；调用 `browser_wait_for_human` 会把该标签页拉到前台，你点一下滑块后 AI 自动恢复后续操作。
- **文献 PDF / SI 鉴权直链下载**：`browser_download` 直接在真实已登录页面的浏览器上下文中执行带 Cookie 的下载并落盘到指定目录，告别 403 与重定向登录页。
- **全平台 Agent 通用**：标准 MCP 协议，同时支持 **stdio** 与 **Streamable HTTP** 两种传输模式，并内置 **DSH 原生 Bundle (`cordis.patch.yml`)**，开箱即用。
- **兼容 Chrome 136+**：默认使用独立持久化配置目录（`~/.local-browser-mcp/profiles/<channel>`），绕开新版 Chrome 禁止在默认 User Data 目录开启远程调试端口的限制，且登录态永久保存。

---

## 快速开始

### 第一步：启动带 CDP 调试端口的本地浏览器

```bash
npx local-browser-mcp launch
```

- 自动检测本机的 Chrome / Edge / Brave（支持 Windows / macOS / Linux）。
- 首次打开后，在里面登录一次你的校园网 / 图书馆 WebVPN / 常用网站，后续所有 AI Agent 都会自动复用这个登录态。
- 随时运行诊断检查连接状态：

```bash
npx local-browser-mcp doctor
```

---

### 第二步：接入你的 AI Agent

一键打印所有 Agent 的配置片段：

```bash
npx local-browser-mcp setup --client all
```

#### 1. DeepSeek Harness (DSH)
本包自带 `cordis.patch.yml`，本身就是一个标准的 **DSH Bundle**！
在 DSH 插件管理面板安装，或直接让 DSH 安装包名：
```
local-browser-mcp
```

#### 2. OpenAI Codex CLI
```bash
codex mcp add local_browser -- npx -y local-browser-mcp serve --auto-launch
```
或手动写入 `~/.codex/config.toml`：
```toml
[mcp_servers.local_browser]
command = "npx"
args = ["-y", "local-browser-mcp", "serve", "--auto-launch"]
```

#### 3. Antigravity
写入 `~/.gemini/antigravity/mcp_config.json`：
```json
{
  "mcpServers": {
    "local-browser": {
      "command": "npx",
      "args": ["-y", "local-browser-mcp", "serve", "--auto-launch"]
    }
  }
}
```

#### 4. 豆包 / Trae / 扣子（Coze）
在 MCP 设置中添加本地 stdio 服务：
```json
{
  "mcpServers": {
    "local-browser": {
      "command": "npx",
      "args": ["-y", "local-browser-mcp", "serve", "--auto-launch"]
    }
  }
}
```
如果客户端需要 **Streamable HTTP** 地址，可运行：
```bash
npx local-browser-mcp serve --http --port 3845 --auto-launch
# MCP 地址：http://127.0.0.1:3845/mcp
```

#### 5. Claude Code / Claude Desktop / Cursor
```bash
claude mcp add local-browser -- npx -y local-browser-mcp serve --auto-launch
```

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

## 安全说明

- CDP 与 HTTP MCP 默认仅监听 `127.0.0.1`（本机回环地址），切勿暴露到公网。
- 默认使用独立的持久化用户目录（`~/.local-browser-mcp/profiles/<channel>`），你可以自主控制把哪些账号登录态提供给 AI Agent。

---

## 开源协议

MIT © [yangdw2024](https://github.com/yangdw2024)

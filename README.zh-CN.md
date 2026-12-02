# local-browser-mcp

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/yangdw2024/local-browser-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/yangdw2024/local-browser-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/local-browser-mcp.svg)](https://www.npmjs.com/package/local-browser-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**遵循最小权限安全隔离的通用本地浏览器 MCP 服务 & DeepSeek Harness (DSH) 原生插件包** —— 让 **DSH、Codex、Antigravity、豆包 / Trae、Claude、Cursor** 通过 CDP 协同操作你本机真实的 **Chrome / Edge / Brave** 浏览器。

定位清晰限定为：**对你已合法登录并授权的本地会话（如高校图书馆、WebVPN、已订阅学术库）提供本地 AI 协助**，不尝试破解或绕过任何 CAPTCHA / 反机器人验证。

![演示](./docs/demo.gif)

---

## 最小权限安全模型（默认开启，工程级护栏）

把 AI Agent 连上带登录态的浏览器属于高敏操作，因此 `local-browser-mcp` 默认内置 5 层硬安全护栏：

1. **隔离科研浏览器模式（Research Profile，默认推荐）**
   - 运行 `npx local-browser-mcp launch --research`（或在 DSH 设置 / 向导页点击 **「启动科研隔离窗口」**）。
   - 启动独立目录 `~/.local-browser-mcp/profiles/research-<channel>`，与你日常主力浏览器里的**银行支付、密码库、个人邮箱 Cookie 物理隔离**——只在该窗口登录科研所需的图书馆与出版商账号即可。
2. **默认高危域黑名单 + 学术白名单模式**
   - **标准模式（默认）**：内置拦截网银/支付（PayPal/Stripe/支付宝/各大银行）、密码管理器（1Password/Bitwarden/LastPass 等）、个人邮箱（Gmail/Outlook/QQ/163 等）、云控制台（AWS/Azure/GCP/Cloudflare/阿里云）、安全设置与 OAuth 授权页（`github.com/settings*`、`*/oauth/authorize*`），以及 `file://`、`chrome://` 和云元数据 IP（`169.254.169.254`）。即使你浏览器开着邮箱/网银标签页，AI 工具也会被硬拒绝读取或截图。
   - **科研严格模式（`research-strict`）**：仅放行学术白名单域名（预置 30+ 主流出版商如 `*.sciencedirect.com`、`*.acs.org`、`*.wiley.com`、`*.rsc.org`、`*.springer.com`、`*.arxiv.org` 等）及你自定义的校内域名。
3. **操作权限分级 & 跨域写操作护栏**
   - 明确区分 **只读工具**（读文本/链接/截图）、**导航工具** 与 **写操作工具**（点击/填表/下载/执行 JS）。
   - `browser_evaluate`（任意 JS 执行）**默认完全禁用**（`allowEvaluate: false`）。
   - 默认 `writePolicy: confirm-cross-origin`：发生跨域跳转或跨域下载时自动拦截，必须显式传入 `confirm_write: true` 才会放行；也可一键切为全盘 `read-only` 只读模式。
4. **防间接 Prompt 注入（Indirect Prompt Injection）**
   - DOM 采集阶段自动过滤 `opacity: 0`、`font-size: 0/1px`、屏幕外隐藏元素及 `aria-hidden` 隐藏注入文本；剥离零宽字符与双向控制字符，并中和网页伪造的分隔符标记。
   - 返回给大模型的网页正文统一使用 `<<<UNTRUSTED_WEB_CONTENT origin="..." trust="untrusted-external-data">>>` 边界标记包裹。
5. **人机协同（不破解、不绕过验证码）**
   - 遇到人机检查或 SSO 登录时，`browser_wait_for_human` 仅将该标签页置顶，等待**你本人**手动点击确认后继续后续流程。

---

## 快速上手

### 方式一：独立科研隔离模式（最推荐）
```bash
# 1. 启动与日常 Cookie 物理隔离的科研专用浏览器
npx -y local-browser-mcp launch --research

# 2. 在打开的窗口里登录你的学校图书馆 / WebVPN / 出版商账号

# 3. 一键自动探测并写入 Codex / Antigravity / Trae / Claude / Cursor 配置
npx -y local-browser-mcp install
```

### 方式二：小白双击图形化安装向导
- **Windows 用户**：前往 [GitHub Releases](https://github.com/yangdw2024/local-browser-mcp/releases/latest) 下载 **`一键安装配置.cmd`**，**直接双击运行**。
- **macOS 用户**：前往 [GitHub Releases](https://github.com/yangdw2024/local-browser-mcp/releases/latest) 下载 **`install-macos.command`**，**双击运行**。
- **命令行打开**：`npx -y local-browser-mcp ui`

### 方式三：DeepSeek Harness (DSH) 内置设置面板
1. 在 DSH 对话框里说：**「帮我安装并启用插件 `local-browser-mcp`」**（或在插件市场安装 `local-browser-mcp`）。
2. 打开 DSH **设置 → 本地浏览器** 即可直接：
   - 查看自动探测到的本机 **Chrome / Edge / Brave** 及各账号配置；
   - 一键 **启动科研隔离窗口** 或切换当前浏览器；
   - 可视化切换 **域名策略（标准 / 科研严格白名单）**、**写操作护栏（跨域确认 / 只读）** 与 **`browser_evaluate` 开关**，立即生效无需重启。

### 方式四：直连 Gemini 网页版 / 手机端（Developer Mode）与多 MCP 聚合网关
Gemini Developer Mode（Connected Apps）是云端 MCP Client，强制要求 **无状态 Streamable HTTP（`POST /mcp`，`GET` 返回 `405`）**、**公网 HTTPS**、**OAuth 2.1（PKCE `S256` + DCR）** 及 **Tool Annotations**（`readOnlyHint` / `destructiveHint`）与 `instructions` —— `v0.6.0` 已原生内置全部能力：

- **方案 A：Tailscale Funnel + 内置 OAuth 2.1（无需域名，最快速）**：
  ```bash
  # 1. 启动 Gemini 预设模式（无状态 Streamable HTTP + OAuth 2.1，终端会打印本地授权口令）
  npx -y local-browser-mcp serve --gemini --public-url https://YOUR_NODE.YOUR_TAILNET.ts.net

  # 2. 用 Tailscale Funnel 将 127.0.0.1:8765 暴露为公网可信 HTTPS
  tailscale funnel 8765
  ```
  打开 `https://gemini.google.com/devmode` → **+ Create new** → 填入 `https://YOUR_NODE.YOUR_TAILNET.ts.net/mcp` 并按提示输入终端打印的本地口令即可完成授权（支持电脑网页版与手机 Gemini App）。
- **方案 B：Cloudflare Named Tunnel + Cloudflare Access Managed OAuth**：
  ```bash
  npx -y local-browser-mcp serve --http --stateless --port 8765 \
    --auth cloudflare-access \
    --cf-team-domain yourteam.cloudflareaccess.com \
    --cf-access-aud YOUR_APPLICATION_AUD
  ```
- **方案 C：路径路由多 MCP 聚合网关（一条隧道 + 一套 OAuth 同时接管浏览器 / 桌面 / 本地 Agent）**：
  ```bash
  npx -y local-browser-mcp gateway init
  # 编辑 ~/.local-browser-mcp/gateway.json 启用其他本地 stdio MCP（如 /desktop/mcp、/agent/mcp）
  npx -y local-browser-mcp gateway --public-url https://YOUR_HOST
  ```
  不同能力按路径解耦（`/browser/mcp`、`/desktop/mcp`、`/agent/mcp`），不膨胀单个应用的工具 Schema；且远程 HTTP 模式下 `browser_wait_for_human` 自动转为异步短返回（`status: "waiting_for_human"`），避免公网网关超时。

---

## 架构与生态边界

![架构图](./docs/preview.svg)

`local-browser-mcp` 严格运行在 **Chromium CDP 协议层**（仅监听 `127.0.0.1` 本机回环）：
- 适合需要复用**用户已合法登录授权会话**的网页阅读、文献与 Supporting Information (SI) 下载；
- 不负责浏览器之外的原生桌面软件控制，也不提供任何无头破解反爬功能。

---

## 提供的 20 个 MCP 工具

| 权限级别 | 工具名 | 说明 |
|---|---|---|
| 只读 | `browser_status` | 查看连接状态、当前隔离模式、安全策略摘要与标签页数 |
| 只读 | `browser_discover` | 自动扫描本机已安装的 Chrome/Edge/Brave、调试状态与账号列表 |
| 只读 | `browser_tabs` | 列出当前标签页（受限高危域标签页自动脱敏并标为 `blocked_by_policy`） |
| 只读 | `browser_snapshot` | 过滤隐藏注入节点后的精简交互 DOM 快照 |
| 只读 | `browser_extract_text` | 提取清洗后的可见正文（带 `<<<UNTRUSTED_WEB_CONTENT>>>` 边界标记） |
| 只读 | `browser_extract_links` | 自动归类扫描 PDF / Supporting Information (SI) / 数据集 / DOI 链接 |
| 只读 | `browser_screenshot` | 截取当前视口或指定区域截图 |
| 只读 | `browser_console` / `browser_network` | 读取控制台日志与近期网络请求 |
| 导航 | `browser_navigate` | 域名策略校验后打开 URL（同步校验重定向后的最终域名） |
| 导航 | `browser_wait_for_human` | 置顶标签页等待用户本人完成人机验证或 SSO 登录 |
| 导航 | `browser_select` | 切换偏好浏览器、`profile_mode`（`research`/`managed`/`attach`）及账号 |
| 导航 | `browser_launch_research` | 一键启动独立隔离的科研浏览器窗口 |
| 导航 | `browser_close_tab` | 关闭指定或当前标签页 |
| 写操作 | `browser_click` / `browser_type` / `browser_press` / `browser_scroll` | 交互操作（受域名策略与跨域写操作护栏保护） |
| 写操作 | `browser_download` | 基于已授权会话下载 PDF/SI（支持 CDP 原生下载回退，受跨域校验保护） |
| 高危写 | `browser_evaluate` | 在页面上下文执行 JS（**默认禁用**，需显式配置 `allowEvaluate: true`） |

---

## 排障诊断与安全策略命令（Chrome/Edge 136+）

Chrome / Edge / Brave **136+** 出于安全限制禁止在默认用户数据目录使用 `--remote-debugging-port`。如遇连接问题，运行一键诊断：
```bash
npx local-browser-mcp doctor
```

通过命令行管理安全策略（持久化在 `~/.local-browser-mcp/config.json`）：
```bash
# 切换为科研严格白名单模式，并保持关闭任意 JS 执行
npx local-browser-mcp security --mode research-strict --write-policy confirm-cross-origin --allow-evaluate false

# 添加你的学校或目标出版商域名到白名单
npx local-browser-mcp security --mode research-strict --allow "*.wiley.com,*.acs.org,*.sciencedirect.com,*.arxiv.org,*.edu.cn"
```

---

## 已知限制

- 依赖本机已安装任一 Chromium 内核浏览器（Chrome、Edge、Brave 或 Chromium）。
- 若选择直连日常浏览器（`chrome://inspect/#remote-debugging`），Chrome 136+ 会在浏览器彻底关闭重启后重置该调试勾选；因此长期稳定使用强烈推荐 **科研隔离模式（`launch --research`）**。
- `browser_download` 优先走同源 `fetch()`，遇到跨域 CDN 防盗链会自动回退到浏览器原生 CDP 下载通道。

---

## 开源协议

MIT © [yangdw2024](https://github.com/yangdw2024)

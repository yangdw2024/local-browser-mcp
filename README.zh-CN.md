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

### 方式零：Antigravity 2.0 原生插件（右侧控制台 + MCP + Skill 一键装好）
```bash
npx -y local-browser-mcp@latest antigravity install
```
自动安装 `agy-local-browser` 到 `~/.gemini/config/plugins/agy-local-browser/`：
- **右侧「Local Browser」控制台**：一键启停 OAuth 2.1 反向总控网关（`/agent/mcp` + `/browser/mcp`）、自动清代理拉起 Cloudflare Tunnel / Tailscale Funnel、实时探测真实浏览器 CDP 标签页与安全策略、检测本机多 Agent CLI（`codex`/`claude`/`dsh`/`agy`/`gemini`/`opencode`）并支持 0 本地额度单次直问网页版 Gemini。
- 内置 `local-browser` MCP 服务与 `gemini-local-control` 技能。详见 [antigravity-plugin/README.md](./antigravity-plugin/README.md)。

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
- **方案 C：控制权反转总控网关（网页版 / 手机 Gemini 直接驱动你本机干活与调度本地 Agent，一条隧道 + 一套 OAuth）**：
  ```bash
  # 同时挂载 /browser/mcp（21 个浏览器工具）+ /agent/mcp（10 个沙盒工作区执行与异步本地 Agent 调度工具）
  npx -y local-browser-mcp gateway --enable-agent --workspace . --public-url https://YOUR_HOST
  ```
  - **`/browser/mcp`**（接入为 `@LocalBrowser`）：操作本机 Chrome / Edge 浏览器。
  - **`/agent/mcp`**（接入为 `@LocalAgent`，默认关闭、需显式 `--enable-agent` 开启且严格限制在 `--workspace` 目录内）：
    - **零本地大模型 Token 消耗的确定性执行器**：`local_workspace_info`、`local_list_files`、`local_read_file`、`local_write_file`、`local_run_command` —— 思考规划全部在网页版/手机 Gemini 完成，本地只跑零推理成本的代码执行器。
    - **异步本地 Agent 调度器**：`agent_dispatch_task`（支持 `codex` / `claude` / `shell`）、`agent_task_status`、`agent_read_logs`、`agent_stop_task`、`agent_list_tasks` —— 重度多步代码任务在后台异步运行，彻底避免云端 30~60 秒 HTTP 超时。

- **通道 B：1 次确定性调用网页版 Gemini（`browser_gemini_ask` / `local-browser-mcp ask`）**：
  当本地脚本或工作流确实需要借用网页版 Gemini 独占能力（如 Notebook / Deep Research / 独立双模型审稿）时，彻底告别 6 步 `snapshot + click + sleep`：
  ```bash
  # 任意本地脚本 / 终端直接调用，本地 LLM 消耗为 0
  npx -y local-browser-mcp ask "用一句话总结固态电解质的核心挑战"
  ```
  或在 MCP 中单次调用 `browser_gemini_ask({ prompt })`（0 DOM 快照污染 + 基于生成状态与文本稳定的精准完成检测）。

- **内置集成工作流技能（`gemini-local-control`）**：
  整套“控制权反转总控网关 + Cloudflare/Tailscale 公网隧道避坑 + OAuth 2.1 授权联调 + Gemini Developer Mode 接入 + 1 次确定性 Recipe”已作为内置 Skill 打包进插件：
  - **DeepSeek Harness (DSH)**：安装 `local-browser-mcp` 插件包后，自动通过 `ctx.skills` 注入全局技能目录，对话里直接提“把本地电脑接进 Gemini Developer Mode”即可自动触发！
  - **Codex / Claude Code / Antigravity / Trae / Cursor**：一条命令即可同步安装到 `~/.dsh/skills` 和 `~/.agents/skills`：
    ```bash
    npx -y local-browser-mcp skill install
    ```

---

### 方式五：Chrome / Edge 侧边栏扩展（桥接所有网页端 AI）+ 精简工具 Profile

仓库内置可加载的 Manifest V3 Side Panel 扩展（`browser-extension/`），同一份代码原生兼容 **Google Chrome 114+** 与 **Microsoft Edge 114+**：

1. 把网关安装为开机常驻后台任务（关闭 IDE / 终端也不掉线）：
   ```bash
   local-browser-mcp gateway autostart install
   ```
2. 打开 `chrome://extensions`（Chrome）或 `edge://extensions`（Edge）→ 开启 **开发者模式** → **加载已解压的扩展程序** → 选择本包的 `browser-extension/` 目录。
3. 运行 `local-browser-mcp gateway token`，把输出的 `adminToken` 粘贴进侧边栏 → 点 **连接并保存**。

侧边栏能力：
- **控制总台**：连接状态、工作区一键切换、路由开关、紧急熔断（Kill Switch）、实时审计日志，以及一键复制 `/agent/mcp`、`/browser/mcp` 公网地址与 OAuth 口令。
- **通用网页 AI 桥接**（覆盖不支持 MCP 的网页端：DeepSeek、豆包、Kimi、通义千问、Gemini、ChatGPT、Claude、Grok、Perplexity 及任意网页通用降级）：一键注入 `<local_tool name="...">{...}</local_tool>` ReAct 协议与工作区概览；可把本地上下文（指定文件、目录树、Git Status / Diff）直接投喂进对话；检测到的 `<local_tool>` 调用以审批卡片呈现——只读工具可自动执行并回填 `<local_tool_result>`，写入/命令默认需点击批准（或按需开启会话级信任开关）。
- 仅访问本机回环 `127.0.0.1`；`/_admin/*` 强制校验 `X-Gateway-Admin-Token`，且仅对 `chrome-extension://` / `extension://` 来源放行 CORS。

**精简工具 Profile（`/<id>/mcp`）**——避免云端连接器一次看到过多工具：

```bash
# 查看已配置 Profile（每个 Profile 都是一条独立 MCP 路由）
local-browser-mcp gateway profile list
# 新增 Profile：仅暴露 /agent/mcp 中匹配 local_* 或 agent_* 的工具
local-browser-mcp gateway profile add coding-minimal --sources /agent/mcp --include "local_*,agent_*" --label "Coding Minimal"
# 重启网关进程后生效，公网地址为 https://YOUR_HOST/coding-minimal/mcp
```

Profile 可聚合一个或多个源路由（`/agent/mcp`、`/browser/mcp` 或任意 `/<upstream>/mcp`），支持包含/排除通配符过滤，仍受网关 OAuth/Bearer 鉴权、Kill Switch 与审计日志约束。

**ChatGPT / Claude 网页端一键连接引导**：

```bash
local-browser-mcp gateway connector chatgpt --route /coding-minimal/mcp --open
local-browser-mcp gateway connector claude  --route /agent/mcp
```

命令会输出（或 `--json` 返回）包含准确 MCP 地址、认证方式、OAuth 回调说明与设置页直达链接的分步指引，配合既有 `/oauth/authorize` 本地口令同意页完成授权。

---

## 架构与生态边界

![架构图](./docs/preview.svg)

`local-browser-mcp` 严格运行在 **Chromium CDP 协议层**（仅监听 `127.0.0.1` 本机回环）：
- 适合需要复用**用户已合法登录授权会话**的网页阅读、文献与 Supporting Information (SI) 下载；
- 不负责浏览器之外的原生桌面软件控制，也不提供任何无头破解反爬功能。

---

## 提供的 MCP 工具（21 个浏览器工具 + 10 个可选 `/agent/mcp` 本地执行与 Agent 调度工具）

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
| 导航 | `browser_gemini_ask` | **1 次确定性调用网页版 Gemini**（0 DOM 快照 Token，自动判定生成完毕） |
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

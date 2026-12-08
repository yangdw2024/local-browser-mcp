---
name: gemini-local-control
description: 一键将网页版/手机端 Gemini（Developer Mode / Connected Apps）反向接入本机电脑，通过 local-browser-mcp 多路由 OAuth 2.1 总控网关（/agent/mcp 沙盒工作区执行与异步本地 Agent 调度 + /browser/mcp 真实浏览器）实现“大脑在云端、手脚在本地”的零本地 LLM 额度控制权反转；同时包含 1 次确定性调用网页版 Gemini（browser_gemini_ask / CLI ask）的零 DOM 污染配方。当用户提到“让网页版 Gemini 操控本地电脑”“手机 Gemini 遥控本地干活”“把本地项目/浏览器接进 Gemini Developer Mode”“搭建 Cloudflare Tunnel / Tailscale Funnel + OAuth 2.1 MCP 网关”“启动 @LocalAgent / @LocalBrowser”“用单次确定性命令调用网页版 Gemini”时使用。
---

# Gemini Local Control — 控制权反转与双向协同工作流

本技能封装了 **`local-browser-mcp`（v0.7.2+）** 已在生产实测验证的完整双通道工作流：
1. **通道 A（核心：控制权反转）**：让 **Web / 手机 Gemini** 作为唯一推理大脑，通过公网 HTTPS + OAuth 2.1（PKCE `S256` + DCR + 本地持久化状态）调用你本机的确定性执行器（`/agent/mcp` 读写文件、跑命令、异步派发 `codex`/`claude`/`dsh`/`agy`/`gemini`/`opencode`/`shell`）和真实浏览器（`/browser/mcp`）——**本地大模型 Token 消耗为 0**。
2. **通道 B（确定性单次配方）**：当本地脚本或流水线确实需要借用网页版 Gemini 独占能力（Notebook / Deep Research / 独立交叉审稿）时，使用 1 次确定性调用 `local-browser-mcp ask "<prompt>"` 或 `browser_gemini_ask`，**0 DOM 快照污染**，不走多步 `snapshot → click → sleep`。

---

## 0. 架构分流铁律（严禁双大脑内耗）

在动手前先按场景对号入座：
- **日常问答 / 本地重度写代码** → 直接用当前本地 Agent，绝不绕浏览器去问网页版 Gemini。
- **想用网页版/手机 Gemini 遥控电脑、吃掉网页版闲置额度** → 走 **通道 A（控制权反转）**：拉起 `/agent/mcp` + 公网 HTTPS 隧道，让网页版 Gemini 亲自调 `local_read_file` / `local_write_file` / `local_run_command`（本地消耗 **0** 份 LLM 额度）。
- **需要真实浏览器登录态抓数据/下论文 PDF & SI** → 本地 Agent 调 `local_browser` MCP（此时对端是权限/数据源，不是第二个大模型）。
- **需要本地脚本/工作流调用网页版 Gemini 独占能力** → 走 **通道 B（1 次确定性 Recipe）**，禁用 `snapshot + type + press + sleep` 六连击。

---

## 1. 启动本地多路由 OAuth 2.1 总控网关

### 1.1 检查端口并选择空闲端口
默认常用端口 `8765` 可能已被其他服务占用，启动前先探测空闲端口（例如 `8765` 占用时改用 `8768`）：

```bash
# 探测本地端口是否空闲（无服务响应即空闲）
curl -sS http://127.0.0.1:8765/health || echo "port 8765 is free"
```

### 1.2 启动网关（挂载 `/browser/mcp` + 沙盒化 `/agent/mcp`）
- `/agent/mcp` 为**显式 opt-in**，通过 `--enable-agent --workspace <目标目录>` 严格锁定工作区根目录（`realpathSync` 校验阻断 `../` 与软链接逃逸，自动拦截 `.env` / `*.key` / `id_rsa` 等凭证文件）。
- 网关必须绑定回环地址 `127.0.0.1`，并开启 `--auth oauth`（或 `--auth cloudflare-access`）。

```bash
npx -y local-browser-mcp@latest gateway \
  --enable-agent \
  --workspace "<YOUR_WORKSPACE_DIR>" \
  --port 8768 \
  --auth oauth \
  --auth-passcode "<OPTIONAL_PASSCODE>"
```

验证网关健康状态：
```bash
curl -sS http://127.0.0.1:8768/health
# 期望返回: {"status":"ok","mode":"gateway-stateless","authMode":"oauth","routes":["/mcp","/browser/mcp","/agent/mcp"]}
```

记录终端打印的 **`OAuth local consent passcode`**（未手动指定时会自动生成随机口令）。

---

## 2. 暴露为公网可信 HTTPS（二选一）

Gemini Developer Mode 强制要求公网可信 HTTPS（不接受 `http://`、`localhost` 或自签名证书）。

### 方案 A：Cloudflare Quick Tunnel（免域名、免登录，最快实测）
> **关键避坑**：若本机开启了 Clash / Mihomo 等本地代理，通过公共代理出口申请 `trycloudflare.com` 容易触发 `429 Tunnelstore request failed`。启动 `cloudflared` 前**清除 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` 环境变量**并强制 `--protocol http2`：

```bash
# Linux / macOS / Git Bash
env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY \
  cloudflared tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:8768
```

若需要长期固定域名，改用 **Cloudflare Named Tunnel**（可叠加 `--auth cloudflare-access --cf-team-domain <team>.cloudflareaccess.com --cf-access-aud <AUD>`）。

### 方案 B：Tailscale Funnel（长期固定 `*.ts.net` HTTPS，无需购买域名）
```bash
# 确认 Tailscale 已在线且 Funnel 已开启
tailscale status
tailscale funnel 8768
```

### 2.3 公网连通性与 OAuth 元数据自检（必做）
拿到公网地址 `PUBLIC_URL`（如 `https://xxxx.trycloudflare.com` 或 `https://node.tailnet.ts.net`）后，**务必先做公网探测**（Cloudflare Quick Tunnel 刚出域名需等 3~6 秒 TLS 生效）：

```bash
# 1. 应返回 HTTP 200 和完整 OAuth 2.1 元数据（含 S256 与 registration_endpoint）
curl -sS "${PUBLIC_URL}/.well-known/oauth-authorization-server"

# 2. 应返回 HTTP 401 且包含 WWW-Authenticate: Bearer ..., resource_metadata="..."
curl -sS -i -X POST -H "Content-Type: application/json" -d "{}" "${PUBLIC_URL}/agent/mcp"
```

---

## 3. 在 Gemini Developer Mode 完成接入与授权

### 3.1 前置条件检查
- Google 账号界面语言需设为 **`English (United States)`**（否则 `/devmode` 入口可能不显示）。
- 已开启 **Gemini Apps Activity**。

### 3.2 接入流程（人工或通过 `local_browser` MCP 全自动完成）
1. 打开 **`https://gemini.google.com/devmode`**。
2. 点击 **Choose an app → + Create new**。
3. 在 **MCP server URL**（`#mcp-url-input`）填入：
   - 本地执行与 Agent 桥接：`https://<PUBLIC_HOST>/agent/mcp`
   - （可选）再新建一个连本机真实浏览器：`https://<PUBLIC_HOST>/browser/mcp`
   - **无需展开 Additional settings 手动填 Client ID/Secret**，网关已内置 RFC 7591 动态客户端注册（DCR）与 PKCE `S256`。
4. 点 **Next** → 滚动授权确认弹窗、勾选信任复选框（`input[type="checkbox"]`）→ 点 **Connect**。
5. 在 Google Account Linking 弹窗中向下滚动至底部 → 点 **Agree and continue**。
6. 自动跳转到本地网关的 **`Authorize Local Browser MCP`** 页面：
   - 在 `#passcode` 输入终端打印的本地口令；
   - 点击 **Approve**（`button.approve`），页面将经过 `oauth-redirect.googleusercontent.com` 自动回跳 `gemini.google.com/devmode`。
7. 在 **Save your custom app** 弹窗中确认已识别全部 10 个工具（`Local Agent Bridge`）或 21 个工具（`Local Browser`）→ 点 **Connect** 保存。
8. 确认右侧 **Developer Mode → Authentication** 显示 **`Connected (Account linked)`**。

### 3.3 端到端冒烟测试
切到右侧 **Event log** 标签，在聊天框发一句只读测试指令：
> `Use Local Agent Bridge to check my workspace info, list the files in src/, and tell me the package name and version from package.json.`

确认 Event log 出现 `local_workspace_info` / `local_list_files` / `local_read_file` 返回 **`200 OK`**，即代表全链路零本地 LLM 额度跑通。

---

## 4. 通道 B：1 次确定性调用网页版 Gemini（零 DOM 污染）

当本地脚本或工作流需要借用网页版 Gemini 独占能力时，直接单次调用：

```bash
# CLI 直调（本地 LLM 消耗 = 0，自动开启新标签、稳定判定生成结束并可选自动关闭）
npx -y local-browser-mcp ask "用一句话总结固态电解质的核心挑战" --close --json
```

或在 MCP 客户端中单次调用 `browser_gemini_ask({ prompt, new_chat: true, close_tab: true })`。

---

## 5. 关键排障与安全收尾

- **避免 Chrome 反复弹出「要允许远程调试吗？」**：
  Chrome 136+ 连接日常个人 Profile 时会每次弹窗提醒。推荐改用独立隔离的科研浏览器窗口：
  `npx local-browser-mcp launch --research`（免弹窗且与日常银行/邮箱 Cookie 物理隔离），并保持单个常驻网关复用长连接。
- **OAuth 授权页点击 Approve 后卡住或报 `Authorization session expired`**：
  确保 `local-browser-mcp >= 0.7.2`（已修复 Chromium 对多跳 302 重定向链执行 CSP `form-action` 校验导致 `net::ERR_ABORTED` 的问题）。
- **安全与退场清理**：
  - 写操作（`local_write_file`、`local_run_command`、`agent_dispatch_task`）均标注 `destructiveHint: true`，Gemini 会弹出人工确认卡片后再执行。
  - 若使用临时 `trycloudflare.com` 隧道测试完毕，提醒用户按需停止后台网关与 `cloudflared` 进程，避免公网入口长期闲置。

---

## 6. Agent-First 零税率 CLI 原语、Site Adapters 与两段式扫码接管（v0.12.0）

- **纯 CLI 浏览器原语（0 MCP Schema 税，统一 `{ok, data, error}` JSON 契约，完整复用 `DEFAULT_DENY_PATTERNS` 与 `research-strict` 护栏）**：
  ```bash
  local-browser-mcp doctor --json
  local-browser-mcp tabs --json
  local-browser-mcp open https://arxiv.org/abs/2301.00001 --new-tab --json
  local-browser-mcp read --mode text --json
  local-browser-mcp screenshot --out preview.png --json
  local-browser-mcp network --limit 20 --json
  ```
- **轻量本地 Site Adapters（`~/.local-browser-mcp/adapters/`）**：
  ```bash
  local-browser-mcp adapter list --json
  local-browser-mcp adapter init my-journal --domain arxiv.org --url "https://arxiv.org/abs/{{id}}" --json
  local-browser-mcp adapter check my-journal --json
  local-browser-mcp adapter test crossref-doi --arg doi=10.1038/s41586-020-2649-2 --dry-run --json
  ```
- **两段式扫码 / 人机验证接管（`--begin` → 干净二维码图 + TTL → `--complete` 串行校验）**：
  - CLI：`local-browser-mcp wait-for-human --begin --qr-selector ".qrcode" --ttl-sec 180 --json`，扫码完成后执行 `local-browser-mcp wait-for-human --complete --url-contains "/dashboard" --json`。
  - MCP：`browser_wait_for_human({ stage: "begin", qr_selector: ".qrcode", ttl_sec: 180 })` 直接向手机端/网页端 Gemini 返回干净二维码图片与过期倒计时，扫码后调 `browser_wait_for_human({ stage: "complete" })`。

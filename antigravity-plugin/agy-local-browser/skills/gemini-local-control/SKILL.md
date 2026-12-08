---
name: gemini-local-control
description: 一键将网页版/手机端 Gemini（Developer Mode / Connected Apps）反向接入本机电脑，通过 local-browser-mcp 多路由 OAuth 2.1 总控网关（/agent/mcp 沙盒工作区执行与多 Agent CLI 调度 codex/claude/dsh/agy/gemini/opencode + /browser/mcp 真实浏览器）实现“大脑在云端、手脚在本地”的零本地 LLM 额度控制权反转；同时包含 1 次确定性调用网页版 Gemini（browser_gemini_ask / CLI ask）的零 DOM 污染配方。当用户提到“让网页版 Gemini 操控本地电脑”“手机 Gemini 遥控本地干活”“把本地项目/浏览器接进 Gemini Developer Mode”“搭建 Cloudflare Tunnel / Tailscale Funnel + OAuth 2.1 MCP 网关”“启动 @LocalAgent / @LocalBrowser”“用单次确定性命令调用网页版 Gemini”时使用。
---

# Gemini Local Control — 控制权反转与双向协同工作流（v0.12.0）

本技能封装了 **`local-browser-mcp`（v0.12.0+）** 与 Antigravity 2.0 原生插件 **`agy-local-browser`** 的完整双通道工作流：
1. **通道 A（核心：控制权反转）**：让 **Web / 手机 Gemini** 作为唯一推理大脑，通过公网 HTTPS + OAuth 2.1（PKCE `S256` + DCR + 持久化 OAuth 状态）调用你本机的确定性执行器（`/agent/mcp` 读写文件、跑命令、异步调度 `codex` / `claude` / `dsh` / `agy` / `gemini` / `opencode` / `shell`）和真实浏览器（`/browser/mcp`）——**本地大模型 Token 消耗为 0**。
2. **通道 B（确定性单次配方）**：当本地脚本或流水线确实需要借用网页版 Gemini 独占能力（Notebook / Deep Research / 独立交叉审稿）时，使用 1 次确定性调用 `local-browser-mcp ask "<prompt>"` 或 `browser_gemini_ask`，**0 DOM 快照污染**，不走多步 `snapshot → click → sleep`。

> **Antigravity 2.0 侧边控制台**：安装 `agy-local-browser` 插件后，右侧 Aux Pane 提供 **Local Browser** 控制台，可一键启动/停止 OAuth 2.1 网关、自动清除代理变量拉起 Cloudflare Tunnel / Tailscale Funnel、一键公网 OAuth 自检、探测本机所有 Agent CLI 状态，并支持通道 B 单次直问网页版 Gemini。

---

## 0. 架构分流铁律（严禁双大脑内耗）

- **日常问答 / 本地重度写代码** → 直接用当前本地 Agent，绝不绕浏览器去问网页版 Gemini。
- **想用网页版/手机 Gemini 遥控电脑、吃掉网页版闲置额度** → 走 **通道 A（控制权反转）**：拉起 `/agent/mcp` + 公网 HTTPS 隧道，让网页版 Gemini 亲自调 `local_read_file` / `local_write_file` / `local_run_command` 或按需派发 `agent_dispatch_task`（支持 `codex` / `claude` / `dsh` / `agy` / `gemini` / `opencode` / `shell`）。
- **需要真实浏览器登录态抓数据/下论文 PDF & SI** → 本地 Agent 调 `local-browser` MCP（此时对端是权限/数据源，不是第二个大模型）。
- **需要本地脚本/工作流调用网页版 Gemini 独占能力** → 走 **通道 B（1 次确定性 Recipe）**，禁用 `snapshot + type + press + sleep` 六连击。

---

## 1. 一键启动本地多路由 OAuth 2.1 总控网关

推荐直接在右侧 **Local Browser** 面板的「Gemini 反向网关」页签一键启动，或运行 CLI：

```bash
npx -y local-browser-mcp@latest gateway \
  --enable-agent \
  --workspace "<YOUR_WORKSPACE_DIR>" \
  --port 8768 \
  --auth oauth \
  --auth-passcode "<OPTIONAL_PASSCODE>"
```

- `/agent/mcp` 通过 `--enable-agent --workspace` 严格锁定工作区根目录（`realpathSync` 校验阻断 `../` 与软链接逃逸，自动拦截 `.env` / `*.key` / `id_rsa` 等凭证文件）。
- OAuth 2.1 客户端注册与令牌默认持久化到 `~/.local-browser-mcp/oauth-state.json`，重启网关无需在 Gemini Developer Mode 重新授权。

---

## 2. 暴露为公网可信 HTTPS（二选一）

- **方案 A：Cloudflare Quick Tunnel**（启动前清除 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` 并强制 `--protocol http2`，避免代理出口触发 `429`）：
  ```bash
  env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY \
    cloudflared tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:8768
  ```
- **方案 B：Tailscale Funnel**（长期固定 `*.ts.net` HTTPS）：
  ```bash
  tailscale funnel 8768
  ```
- 启动后在侧边控制台点击「公网 OAuth 自检」或用 `curl` 验证 `/.well-known/oauth-authorization-server`（200 + `S256` + `registration_endpoint`）与 `POST /agent/mcp`（401 + `WWW-Authenticate: Bearer`）。

---

## 3. 在 Gemini Developer Mode 完成接入

1. 打开 `https://gemini.google.com/devmode`（Google 账号语言需为 `English (United States)` 并开启 Gemini Apps Activity）。
2. 新建 App，填入 `https://<PUBLIC_HOST>/agent/mcp`（和可选的 `https://<PUBLIC_HOST>/browser/mcp`），无需填 Client ID/Secret（内置 RFC 7591 DCR + PKCE `S256`）。
3. 跳转到本地授权页后输入本地口令并点 **Approve**，保存并确认状态为 **`Connected (Account linked)`**。
4. 测试完成后，在侧边控制台一键点击「关闭隧道 / 停止网关」，避免公网入口长期闲置。

---

## 4. Agent-First CLI 原语、Site Adapters 与两段式扫码（v0.12.0）

- **纯 CLI 浏览器原语（统一 `{ok, data, error}` JSON 契约，完整保留安全黑名单与写保护）**：
  - `local-browser-mcp doctor|tabs|open|read|click|type|screenshot|network --json`
- **本地 Site Adapters（`~/.local-browser-mcp/adapters/`）**：
  - `local-browser-mcp adapter list|init|check|test --json`
- **两段式扫码 / 人机验证接管**：
  - CLI：`local-browser-mcp wait-for-human --begin --ttl-sec 180 --json` 截取干净二维码图并附 TTL，扫码后 `local-browser-mcp wait-for-human --complete --json`。
  - MCP：`browser_wait_for_human({ stage: "begin" | "complete", qr_selector, ttl_sec })`。

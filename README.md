# local-browser-mcp (`local-agent-mcp`)

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/yangdw2024/local-browser-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/yangdw2024/local-browser-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/local-browser-mcp.svg)](https://www.npmjs.com/package/local-browser-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.24932732.svg)](https://doi.org/10.5281/zenodo.24932732)
[![Release](https://img.shields.io/github/v/release/yangdw2024/local-browser-mcp?style=flat-square&color=2563eb&label=Release)](https://github.com/yangdw2024/local-browser-mcp/releases) [![Website](https://img.shields.io/badge/Website-Live_Portal-2563eb?style=flat-square&logo=githubpages&logoColor=white)](https://yangdw2024.github.io/local-browser-mcp/) [![Platform](https://img.shields.io/badge/platform-Windows_%7C_macOS_%7C_Linux-475569?style=flat-square)](https://yangdw2024.github.io/local-browser-mcp/) [![MCP](https://img.shields.io/badge/MCP-Compatible-10b981?style=flat-square)](glama.json)

**Cloud AI Reverse-Control Gateway & Least-Privilege Browser/Agent/Desktop MCP (`local-agent-mcp` / `local-browser-mcp`)** — Connect **Gemini Web/Mobile, ChatGPT, and Claude** (using your existing cloud subscription, **0 local LLM cost**) to a **single unified `/agent/mcp` OAuth 2.1 endpoint** on your workstation:

- **Sandboxed Multi-Workspace Files & Git**: Read, diff-edit (`local_edit_file`), ripgrep-search (`local_search_text`), inspect Git (`local_git_inspect`), and batch-execute (`local_batch_exec`).
- **Async Local CLI Agent Dispatch**: Delegate coding/refactoring to **`codex`**, **`claude`**, **`dsh`**, **`agy`**, **`gemini`**, **`opencode`**, or **`shell`** with heavy-concurrency queueing and completion notifications.
- **Unified Real Browser Control (`local_browser_action`)**: Directly control your local Chrome, Edge, or Brave over CDP (`navigate`, `snapshot`, `extract_text`, `click`, `type`, `screenshot`, `evaluate`) — **no separate `/browser/mcp` connection required**.
- **Unified Native Desktop Control (`local_desktop_action`)**: Observe and operate native desktop windows via `omni-desktop` CLI (`windows`, `observe`, `act`, `hud`, `policy`) with dry-run & Policy Gate.
- **Also mounts dedicated sub-routes** (`/browser/mcp`, `/desktop/mcp`, plus hot-mountable `stdio` MCP upstreams in `gateway.json`) and works natively with **DeepSeek Harness (DSH), OpenAI Codex, Antigravity 2.0, Claude Code, and Cursor**.

![Antigravity 2.0 Sidecar & OAuth 2.1 Multi-Client Gateway Demo](docs/media/demo.gif)

![Demo](./docs/demo.gif)

---

## Least-Privilege Security Model (Default-On)

Connecting an AI agent to an authenticated browser is high-sensitivity. `local-browser-mcp` ships with **hard security guardrails enabled by default** so engineers can run it safely on daily workstations:

1. **Isolated Research Browser Profile (Recommended Default)**
   - Run `npx local-browser-mcp launch --research` (or click **Launch research window** in DSH Settings / Web Setup Wizard).
   - Opens a physically separated profile at `~/.local-browser-mcp/profiles/research-<channel>` — completely isolated from your personal banking, password manager, and webmail cookies. Log in only to your academic/institutional portals inside this profile.
2. **Default High-Risk Domain Denylist & Academic Allowlist**
   - **Standard mode (default)** automatically blocks access to banking/payment portals, password managers (1Password, Bitwarden, LastPass, etc.), webmail (`mail.google.com`, `outlook.*`, etc.), cloud consoles (AWS, Azure, GCP, Cloudflare), sensitive security/OAuth endpoints (`github.com/settings*`, `*/oauth/authorize*`), `file://`, `chrome://`, and cloud metadata IPs (`169.254.169.254`). Even if a sensitive tab is open in your browser, MCP read/write/screenshot tools refuse to touch it.
   - **Research Strict mode** (`--security-mode research-strict` or `local-browser-mcp security --mode research-strict`) enforces an **allowlist-only** policy pre-populated with 30+ academic publishers (`*.sciencedirect.com`, `*.acs.org`, `*.wiley.com`, `*.rsc.org`, `*.springer.com`, `*.nature.com`, `*.arxiv.org`, etc.) plus your custom campus/WebVPN domains.
3. **Operation Privilege Tiering & Cross-Origin Write Guard**
   - Tools are tiered into `read`, `navigate`, and `write`.
   - `browser_evaluate` (arbitrary JS execution) is **disabled by default** (`allowEvaluate: false`).
   - `writePolicy` defaults to `confirm-cross-origin`: cross-origin writes (`browser_click`, `browser_type`, `browser_press`, `browser_download`) are blocked unless explicitly confirmed (`confirm_write: true`). You can also lock the session to `read-only`.
4. **Indirect Prompt-Injection Defense**
   - Hidden DOM text (`opacity: 0`, `font-size: 0/1px`, offscreen, `aria-hidden`), invisible Unicode/bidi override characters, and spoofed boundary tags are stripped before returning text or snapshots to the LLM.
   - All extracted page content is wrapped in explicit untrusted-data boundaries (`<<<UNTRUSTED_WEB_CONTENT origin="..." trust="untrusted-external-data">>>`).
5. **Human-in-the-Loop Policy**
   - `local-browser-mcp` **never bypasses or cracks CAPTCHAs or anti-bot protections**. If an authorized site presents an interactive human check or SSO login, `browser_wait_for_human` brings the tab forward so **you** complete it manually.

---

## Quick Start

### Option 0: Antigravity 2.0 Native Plugin (Sidecar Aux Pane + MCP + Skill)
```bash
npx -y local-browser-mcp@latest antigravity install
```
Installs `agy-local-browser` into `~/.gemini/config/plugins/agy-local-browser/` with:
- **Local Browser Aux Pane** (1-click OAuth 2.1 Gemini Reverse-Control Gateway, proxy-stripped Cloudflare Tunnel / Tailscale Funnel, real browser CDP tab monitor, multi-agent CLI matrix for `codex`/`claude`/`dsh`/`agy`/`gemini`/`opencode`, and 0-token Gemini Web `ask`).
- Built-in `local-browser` MCP server + `gemini-local-control` skill. See [antigravity-plugin/README.md](./antigravity-plugin/README.md).

### Option 1: Isolated Research Profile (Recommended)
```bash
# 1. Launch an isolated Research Browser Profile (no daily cookies/passwords)
npx -y local-browser-mcp launch --research

# 2. Log into your university library / WebVPN / publisher inside that window

# 3. Auto-configure your AI agents (Codex, Antigravity, Trae, Claude, Cursor)
npx -y local-browser-mcp install
```

### Option 2: Visual One-Click Setup Wizard
- **Windows**: Download [`一键安装配置.cmd`](https://github.com/yangdw2024/local-browser-mcp/releases/latest) and **double-click** it.
- **macOS**: Download [`install-macos.command`](https://github.com/yangdw2024/local-browser-mcp/releases/latest) and **double-click** it.
- **CLI**: `npx -y local-browser-mcp ui`

### Option 3: DeepSeek Harness (DSH) Native Bundle
1. Tell DSH in chat: **"Install plugin `local-browser-mcp`"** (or install from Plugin Manager).
2. Open **Settings → Local browser** inside DSH to:
   - Auto-discover installed **Chrome / Edge / Brave** browsers and profiles
   - Launch an isolated **Research window**
   - Switch active browser, security mode (`Standard` / `Research Strict`), write guard (`Confirm cross-origin` / `Read-only`), and `browser_evaluate` toggle live without restarting DSH.

### Option 4: Gemini Developer Mode (Web & Mobile) & Multi-MCP Gateway
Gemini Developer Mode is a cloud MCP client that requires **stateless Streamable HTTP (`POST /mcp`)**, **public HTTPS**, **OAuth 2.1 (`PKCE S256`)**, and MCP **Tool Annotations** (`readOnlyHint` / `destructiveHint`) — all built into `v0.6.0`:

- **Option A — Tailscale Funnel + Built-in OAuth 2.1 (zero custom domain)**:
  ```bash
  # 1. Start stateless Streamable HTTP + OAuth 2.1 (prints a local consent passcode)
  npx -y local-browser-mcp serve --gemini --public-url https://YOUR_NODE.YOUR_TAILNET.ts.net

  # 2. Expose 127.0.0.1:8765 over trusted HTTPS
  tailscale funnel 8765
  ```
  Then open `https://gemini.google.com/devmode` → **+ Create new** → enter `https://YOUR_NODE.YOUR_TAILNET.ts.net/mcp`.
- **Option B — Cloudflare Named Tunnel + Cloudflare Access Managed OAuth**:
  ```bash
  npx -y local-browser-mcp serve --http --stateless --port 8765 \
    --auth cloudflare-access \
    --cf-team-domain yourteam.cloudflareaccess.com \
    --cf-access-aud YOUR_APPLICATION_AUD
  ```
- **Option C — Control-Plane Inversion Gateway (Web/Mobile Gemini controls BOTH Browser AND Local Workspace / Local Agents over ONE tunnel & OAuth)**:
  ```bash
  # Mount /browser/mcp (21 browser tools) + /agent/mcp (10 sandboxed local executor & async codex/claude tools)
  npx -y local-browser-mcp gateway --enable-agent --workspace . --public-url https://YOUR_HOST
  ```
  - **`/browser/mcp`** (`@LocalBrowser`): your local Chrome/Edge browser.
  - **`/agent/mcp`** (`@LocalAgent`, opt-in via `--enable-agent`, strictly confined to `--workspace`):
    - **0 local LLM tokens**: `local_workspace_info`, `local_list_files`, `local_read_file`, `local_write_file`, `local_run_command` — Gemini thinks in the cloud, your machine executes deterministically.
    - **Async local Agent dispatch**: `agent_dispatch_task` (`codex` / `claude` / `shell`), `agent_task_status`, `agent_read_logs`, `agent_stop_task`, `agent_list_tasks` — heavy coding jobs run asynchronously in the background without hitting cloud HTTP timeouts.

- **Deterministic 1-Call Gemini Web Recipe (Channel B — 0 DOM snapshot bloat)**:
  When a local script or agent genuinely needs Gemini Web's unique features (Notebooks, Deep Research, independent second-opinion review), avoid multi-step `snapshot + click` loops:
  ```bash
  # 0 local LLM tokens from any terminal/script
  npx -y local-browser-mcp ask "Summarize key design tradeoffs of solid-state electrolytes"
  ```
  Or call the single atomic MCP tool `browser_gemini_ask({ prompt })` (event/stability-based completion, no blind `sleep`).

- **Bundled Agent Skill (`gemini-local-control`)**:
  The complete end-to-end Control-Plane Inversion workflow (gateway startup, Cloudflare Tunnel / Tailscale Funnel exposure, OAuth 2.1 verification, Gemini Developer Mode linking, and 1-call Recipe rules) is packaged right inside `local-browser-mcp`:
  - **DSH**: Automatically registered into the DSH skill catalog as soon as you install the `local-browser-mcp` bundle!
  - **Codex / Claude Code / Antigravity / Trae / Cursor**: Install to `~/.dsh/skills` & `~/.agents/skills` in one command:
    ```bash
    npx -y local-browser-mcp skill install
    ```

---

### Option 5: Chrome & Edge Side Panel Extension (Bridge Every Web AI) + Curated Tool Profiles

A ready-to-load Manifest V3 Side Panel extension lives in `browser-extension/` and runs identically in **Google Chrome 114+** and **Microsoft Edge 114+**:

1. Install the gateway as an always-on background task (survives closing the IDE / terminal):
   ```bash
   local-browser-mcp gateway autostart install
   ```
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge), enable **Developer mode**, choose **Load unpacked**, and select the `browser-extension/` folder from this package.
3. Run `local-browser-mcp gateway token` and paste the printed `adminToken` into the side panel → **连接并保存 (Connect & Save)**.

What the side panel gives you:
- **Control plane**: connection status, one-click workspace switcher, per-route toggles, emergency **Kill Switch**, live audit log, copy `/agent/mcp` & `/browser/mcp` URLs + OAuth passcode.
- **Universal Web AI bridge** for sites without MCP support (DeepSeek, Doubao, Kimi, Qwen/Tongyi, Gemini, ChatGPT, Claude, Grok, Perplexity, plus generic fallback): one click injects the `<local_tool name="...">{...}</local_tool>` ReAct protocol and workspace overview; local context (`package.json`, directory tree, `git status/diff`) can be fed into the chat; detected `<local_tool>` calls surface as approval cards — read-only tools can auto-execute and reply with `<local_tool_result>`, while writes/commands require approval unless the session trust toggle is enabled.
- Only loopback (`127.0.0.1`) is contacted; `/_admin/*` requires the `X-Gateway-Admin-Token` header and accepts CORS only from `chrome-extension://` / `extension://` origins.

**Curated Tool Profiles (`/<id>/mcp`)** — keep cloud connector tool lists focused:

```bash
# List profiles (each profile is exposed as its own MCP route)
local-browser-mcp gateway profile list
# Add a profile: only /agent/mcp tools matching local_* or agent_*
local-browser-mcp gateway profile add coding-minimal --sources /agent/mcp --include "local_*,agent_*" --label "Coding Minimal"
# Restart the gateway process afterwards; the profile is live at https://YOUR_HOST/coding-minimal/mcp
```

Profiles aggregate tools from one or more source routes (`/agent/mcp`, `/browser/mcp`, or any `/<upstream>/mcp`), filter by include/exclude globs, still require gateway OAuth/bearer auth, and keep the same Kill Switch and audit trail.

**One-click connector onboarding (ChatGPT / Claude web)**:

```bash
local-browser-mcp gateway connector chatgpt --route /coding-minimal/mcp --open
local-browser-mcp gateway connector claude  --route /agent/mcp
```

Both print (or `--json` emit) a step-by-step guide with the exact MCP URL, auth mode, OAuth callback notes and settings deep link, working with the existing `/oauth/authorize` local passcode consent page.

### Verified ChatGPT Web setup (v1.2.1)

Use a publicly reachable **HTTPS standard port 443** endpoint with OAuth 2.1. In ChatGPT Web, add the exact MCP URL `https://<host>/agent/mcp`; the gateway advertises **CIMD** and **DCR** so the client can discover metadata and register dynamically. The default short description is **“Cloud AI Reverse-Control Gateway for a local browser and agent MCP.”** The plugin icon is [`assets/chatgpt-plugin-icon.png`](./antigravity-plugin/agy-local-browser/assets/chatgpt-plugin-icon.png).

For browser automation, reuse one CDP session for DOM work and use `omni-desktop` for native or popup windows. This avoids repeatedly triggering Chrome remote-debugging permission prompts.

---

## Architecture & Ecosystem Boundary

![Architecture](./docs/preview.svg)

`local-browser-mcp` operates strictly at the **Chromium CDP browser layer** (`127.0.0.1` loopback only):
- Use `local-browser-mcp` when an AI agent needs to read or download from web portals where **you already hold legitimate access** (institutional subscriptions, authenticated web apps, PDF/Supporting Information retrieval).
- It does **not** control non-browser native desktop apps (use a dedicated desktop automation MCP for those) and does **not** run headless CAPTCHA-solving scripts.

---

## Available MCP Tools (21 Browser + 10 Opt-In Agent Bridge)

| Tier | Tool | Description |
|---|---|---|
| Read | `browser_status` | Connection status, active preference, profile mode, security policy summary, open tabs |
| Read | `browser_discover` | Auto-discover installed browsers (`Chrome`/`Edge`/`Brave`), live debugging status, and profiles |
| Read | `browser_tabs` | List open tabs (tabs on restricted domains are redacted & marked `blocked_by_policy`) |
| Read | `browser_snapshot` | Sanitized numbered DOM snapshot (`ref` IDs + boxes; skips hidden/invisible injection nodes) |
| Read | `browser_extract_text` | Extract visible text wrapped in `<<<UNTRUSTED_WEB_CONTENT>>>` boundary markers |
| Read | `browser_extract_links` | Categorized academic PDF / Supporting Information (SI) / dataset / DOI link scanner |
| Read | `browser_screenshot` | Capture viewport or clipped region as PNG/JPEG image |
| Read | `browser_console` | Read captured console logs & uncaught exceptions |
| Read | `browser_network` | Inspect recent network requests (status, MIME type, URLs) |
| Navigate | `browser_navigate` | Navigate within allowed domains (checks both target URL and post-redirect URL) |
| Navigate | `browser_wait_for_human` | Focus tab and wait for human completion of interactive SSO / human checks |
| Navigate | `browser_select` | Switch preferred browser channel (`auto`/`chrome`/`edge`/`brave`), `profile_mode`, and profile |
| Navigate | `browser_launch_research` | Launch an isolated Research Browser Profile separated from everyday personal cookies |
| Navigate | `browser_gemini_ask` | **1-call deterministic Gemini Web recipe** (0 DOM snapshot tokens, stability-based completion) |
| Navigate | `browser_close_tab` | Close a specific tab or active tab |
| Write | `browser_click` | Click element (`ref` / `selector` / `x,y`), guarded by cross-origin write policy |
| Write | `browser_type` | Insert text into target element, guarded by cross-origin write policy |
| Write | `browser_press` | Press a keyboard key, guarded by cross-origin write policy |
| Write | `browser_scroll` | Scroll page with mouse-wheel events |
| Write | `browser_download` | Authenticated download (in-page `fetch()` + native CDP fallback), policy-checked |
| High-Risk Write | `browser_evaluate` | Execute JS in page context (**disabled by default**; requires `security.allowEvaluate=true`) |

---

## Troubleshooting & Chrome/Edge 136+ Diagnostics

Chrome, Edge, and Brave **136+** block `--remote-debugging-port` against the default User Data directory for security.

Run `doctor` anytime to inspect detected browsers, stale `DevToolsActivePort` files, active security policy, and configured agents:
```bash
npx local-browser-mcp doctor
```

Configure security policies via CLI (stored in `~/.local-browser-mcp/config.json`):
```bash
# Lock to academic allowlist + read-only or cross-origin confirmation
npx local-browser-mcp security --mode research-strict --write-policy confirm-cross-origin --allow-evaluate false

# Add your university domain / WebVPN to the allowlist
npx local-browser-mcp security --mode research-strict --allow "*.wiley.com,*.acs.org,*.sciencedirect.com,*.arxiv.org,*.edu"
```

---

## Known Limitations

- Requires a local Chromium-based browser (Chrome, Edge, Brave, or Chromium) installed on the host.
- When attaching directly to an everyday Chrome/Edge 136+ window via `chrome://inspect/#remote-debugging`, Chrome intentionally keeps that permission scoped to the current browser run; if the browser restarts, either use the persistent **Research Profile** (`launch --research`) or re-check remote debugging.
- `browser_download` via in-page `fetch()` requires readable response size in memory; cross-origin CDN links automatically fall back to native CDP downloads.

---

## License

MIT © [yangdw2024](https://github.com/yangdw2024)

---

## Governance & Resources

- **Interactive Website**: [https://yangdw2024.github.io/local-browser-mcp/](https://yangdw2024.github.io/local-browser-mcp/)
- **Trust & Policies**: [Security Policy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Changelog](CHANGELOG.md)

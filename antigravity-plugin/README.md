# `agy-local-browser` — Antigravity 2.0 Native Plugin

Native Antigravity 2.0 plugin (Aux Pane Sidecar + MCP Server + `gemini-local-control` Skill) for **`local-browser-mcp`**.

## What You Get

1. **Gemini Reverse-Control Gateway Tab**:
   - One-click Start/Stop of the local **OAuth 2.1 Multi-Route Gateway** (`/agent/mcp` confined to your selected workspace + `/browser/mcp` real local browser, with persistent OAuth token storage in `~/.local-browser-mcp/oauth-state.json`).
   - One-click **Cloudflare Quick Tunnel** (automatically strips `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` and uses `--protocol http2` to avoid 429 errors) or **Tailscale Funnel**.
   - Automatic public HTTPS URL extraction, one-click OAuth 2.1 `S256` + DCR public self-check, and clean child-process teardown on Stop/exit.
2. **Real Local Browser CDP Tab**:
   - Live probe of `127.0.0.1:<CDP_PORT>` with open tab list and one-click launch of an isolated Research Browser Profile (Chrome / Edge / Brave / Chromium).
   - Live editor for least-privilege security policy (`standard` / `research-strict`, `writePolicy`).
3. **Multi-Agent CLI Matrix & 0-Token Gemini Web Ask**:
   - Detects installed local CLIs that cloud Gemini can orchestrate asynchronously via `agent_dispatch_task`: **`codex`**, **`claude`**, **`dsh`**, **`agy`**, **`gemini`**, **`opencode`**, plus `cloudflared`, `tailscale`, `git`, `node`, `python`.
   - Built-in Channel B deterministic 1-call `ask` panel (`local-browser-mcp ask --close --json`) spending 0 local LLM tokens.
4. **Built-in `local-browser` MCP Server**:
   - Registers all 21 browser automation tools directly in Antigravity with zero manual JSON editing.

## Installation

### Option 1: One-Click npx Command (Cross-Platform)

```bash
npx -y local-browser-mcp@latest antigravity install
```

### Option 2: From This Repository

**Windows** (double-click `install.bat` or run PowerShell):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\antigravity-plugin\install.ps1
```

**macOS / Linux**:

```bash
bash ./antigravity-plugin/install.sh
```

To uninstall:

```bash
npx -y local-browser-mcp@latest antigravity uninstall
```

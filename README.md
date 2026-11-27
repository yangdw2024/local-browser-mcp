# local-browser-mcp

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/local-browser-mcp.svg)](https://www.npmjs.com/package/local-browser-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**Universal MCP server & native DeepSeek Harness (DSH) bundle** that bridges AI coding/research agents — **DeepSeek Harness (DSH), OpenAI Codex, Antigravity, Doubao / Trae, Claude Code, Claude Desktop, Cursor** — directly to your **real local Chrome, Edge, or Brave browser** over the Chrome DevTools Protocol (CDP).

Unlike headless scrapers or `curl`/`web_fetch` (which get blocked with **Cloudflare 403** on RSC, Wiley, ACS, Elsevier, Springer, and paywalled portals), `local-browser-mcp` reuses your **real browser fingerprint, cookies, campus/institutional login, and persistent profile** — with built-in **human-in-the-loop CAPTCHA waiting** and **authenticated PDF / Supporting Information (SI) downloading**.

![Architecture](./docs/preview.svg)

---

## Why `local-browser-mcp`?

| Problem | Headless / `web_fetch` | `local-browser-mcp` |
|---|---|---|
| Cloudflare 403 / TLS fingerprinting | Blocked immediately | Uses your real Chrome/Edge/Brave binary & TLS stack |
| Campus VPN / Institutional SSO / Cookies | No login state | Persistent local profile keeps all logins & cookies |
| Cloudflare Turnstile / CAPTCHA | Stuck forever | Auto-detects challenge + `browser_wait_for_human` resumes automatically once you click |
| Downloading PDFs / SI files behind auth | Fails with 403 / HTML login page | `browser_download` fetches inside the real authenticated page context |
| Multi-agent compatibility | Locked to one app | Standard MCP (`stdio` + `Streamable HTTP`) + native DSH bundle |
| Heavy browser downloads (300 MB+) | Playwright downloads its own Chromium | Zero browser binaries downloaded — uses the Chrome/Edge you already have |

---

## Quick Start

### 1. Launch your local browser with CDP enabled

```bash
npx local-browser-mcp launch
```

- Automatically detects **Chrome**, **Edge**, or **Brave** on Windows, macOS, and Linux.
- Opens a **persistent dedicated profile** (`~/.local-browser-mcp/profiles/<channel>`) so:
  - Your cookies, campus/institutional logins, and Cloudflare clearances are saved permanently across restarts.
  - It works cleanly on **Chrome 136+** (which blocks `--remote-debugging-port` on the default User Data directory).
- Check connectivity anytime:

```bash
npx local-browser-mcp doctor
```

> **Tip:** Log in once to your university library / WebVPN / publisher accounts in this browser window — every connected AI agent will immediately inherit that access.

---

### 2. Connect your AI Agent

Generate copy-paste configs for all agents anytime with:

```bash
npx local-browser-mcp setup --client all
```

#### DeepSeek Harness (DSH)
`local-browser-mcp` ships with a built-in `cordis.patch.yml` DSH bundle manifest!
Install directly as a bundle in DSH Plugin Manager:
```
local-browser-mcp
```
Or ask DSH to install bundle `local-browser-mcp`.

#### OpenAI Codex CLI
```bash
codex mcp add local_browser -- npx -y local-browser-mcp serve --auto-launch
```
Or add to `~/.codex/config.toml`:
```toml
[mcp_servers.local_browser]
command = "npx"
args = ["-y", "local-browser-mcp", "serve", "--auto-launch"]
```

#### Antigravity (Gemini)
Add to `~/.gemini/antigravity/mcp_config.json`:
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

#### Doubao / Trae / Coze
Add as a stdio MCP server in Trae / Doubao MCP settings:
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
Need a **Streamable HTTP** endpoint instead of stdio?
```bash
npx local-browser-mcp serve --http --port 3845 --auto-launch
# Endpoint: http://127.0.0.1:3845/mcp
```

#### Claude Code / Claude Desktop / Cursor
```bash
# Claude Code
claude mcp add local-browser -- npx -y local-browser-mcp serve --auto-launch
```
Or add the same `mcpServers` JSON block to `claude_desktop_config.json` or `.cursor/mcp.json`.

---

## Available MCP Tools (16)

| Tool | Description |
|---|---|
| `browser_status` | Check CDP connection, browser version, open tabs, and detected local browsers |
| `browser_tabs` | List open page tabs (`tab_id`, `title`, `url`) |
| `browser_navigate` | Navigate to a URL (optionally in a new tab) and auto-detect Cloudflare / CAPTCHA challenges |
| `browser_snapshot` | Compact numbered DOM snapshot of visible & interactive elements with `ref` IDs and bounding boxes |
| `browser_extract_text` | Extract clean visible text from the page or a CSS selector |
| `browser_click` | Click by `ref`, CSS `selector`, or viewport `x`/`y` |
| `browser_type` | Insert text into focused element or target (`ref` / `selector` / `x,y`) |
| `browser_press` | Press a keyboard key (`Enter`, `Tab`, `Escape`, arrows, etc.) |
| `browser_scroll` | Scroll page with real mouse-wheel events |
| `browser_screenshot` | Capture viewport or clipped region as PNG/JPEG image |
| `browser_download` | **Authenticated file download** inside the real browser session (ideal for PDFs, SI zips/docx, datasets) |
| `browser_wait_for_human` | Focuses the tab and waits for you to click a Cloudflare Turnstile / CAPTCHA / SSO login, resuming automatically |
| `browser_evaluate` | Run async JavaScript in the page context and return JSON result |
| `browser_console` | Read captured console logs & uncaught exceptions |
| `browser_network` | Inspect recent network requests (status, MIME type, URLs — great for discovering PDF/SI URLs) |
| `browser_close_tab` | Close a specific tab or active tab |

---

## CLI Reference

```bash
local-browser-mcp launch [--channel chrome|edge|brave] [--port 9222] [--user-data-dir <dir>]
local-browser-mcp doctor [--cdp-url http://127.0.0.1:9222]
local-browser-mcp serve  [--cdp-url <url>] [--auto-launch] [--download-dir <dir>] [--http --port 3845]
local-browser-mcp setup  [--client dsh|codex|antigravity|doubao|trae|claude-code|claude-desktop|cursor|all]
```

Environment variables:
- `LOCAL_BROWSER_CDP_URL` (default `http://127.0.0.1:9222`)
- `LOCAL_BROWSER_AUTO_LAUNCH=1`
- `LOCAL_BROWSER_CHANNEL` (`chrome` | `edge` | `brave` | `chromium`)
- `LOCAL_BROWSER_DOWNLOAD_DIR` (default current working directory)
- `LOCAL_BROWSER_HTTP_PORT` (default `3845`)

---

## Security Note

- CDP binds to `127.0.0.1` (localhost only). Never expose port `9222` or `3845` to public networks.
- `local-browser-mcp` uses a dedicated persistent profile by default (`~/.local-browser-mcp/profiles/<channel>`) so you control exactly which accounts and institutional sessions are shared with AI agents.

---

## License

MIT © [yangdw2024](https://github.com/yangdw2024)

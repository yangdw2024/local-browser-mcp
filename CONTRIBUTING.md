# Contributing to `local-browser-mcp`

Thank you for your interest in contributing!

## Development Setup

```bash
git clone https://github.com/yangdw2024/local-browser-mcp.git
cd local-browser-mcp
npm install
npm run build
npm test
```

## Project Structure

- `src/browser-launcher.ts` — Cross-platform Chrome/Edge/Brave/Chromium binary, `DevToolsActivePort`, Research Profile, and profile discovery + browser launcher.
- `src/security.ts` — Least-privilege domain allowlist/denylist engine, write-operation & cross-origin guards, and indirect prompt-injection sanitization.
- `src/preferences.ts` — Shared persistent configuration (`~/.local-browser-mcp/config.json`).
- `src/cdp-client.ts` — Browser-level CDP multiplexer, DOM snapshot, interactive actions, link extractor, and authenticated `fetch` + native CDP download fallback.
- `src/mcp-server.ts` — 20 MCP tools with `readOnlyHint`/`destructiveHint` Tool Annotations and server-level routing `instructions`.
- `src/oauth.ts` — OAuth 2.1 (PKCE `S256` + RFC 7591 DCR + RFC 8414/9728 metadata + Google redirect allowlist), Bearer token, and Cloudflare Access JWT verification.
- `src/transports.ts` — `stdio`, stateful Streamable HTTP, and stateless Streamable HTTP (`405` on `GET /mcp`) for Gemini Developer Mode & cloud tunnels.
- `src/gateway.ts` — Thin path-routed Multi-MCP Gateway (`/browser/mcp`, opt-in `/agent/mcp`, plus configurable local `stdio` MCP upstreams under one OAuth 2.1 gate).
- `src/agent-bridge.ts` — Sandboxed Local Workspace Executor & Asynchronous Local CLI Agent Dispatcher (`codex`, `claude`, `shell`) for control-plane inversion (`/agent/mcp`).
- `src/recipes/gemini.ts` — Deterministic single-call Gemini Web recipe (`browser_gemini_ask` & CLI `ask`) with zero DOM snapshot bloat and stability-based completion detection.
- `skills/gemini-local-control/SKILL.md` & `src/skill-installer.ts` — Bundled Agent Skill auto-registered in DSH via `ctx.skills.registerProvider` and installable for Codex/Claude/Antigravity/Trae via `local-browser-mcp skill install`.
- `src/auto-installer.ts` — Safe backup-first config merger for Codex, Antigravity, Trae / Trae CN, Claude, and Cursor.
- `src/gui-wizard.ts` — Localhost Web Setup Wizard (`127.0.0.1`) with CSRF protection.
- `src/dsh-host.ts` & `client/dsh-client.js` — Native DeepSeek Harness (DSH) Host HTTP bridge and `Settings → Local browser` React panel.

## Guidelines

- Keep `client/dsh-client.js` dependency-free beyond `require('react')` and DSH `--dsw-alias-*` CSS theme tokens.
- Never modify user configuration files without creating a timestamped backup first.
- Add or update unit tests under `src/test/` for any new functionality and ensure `npm run build && npm test` passes cleanly.

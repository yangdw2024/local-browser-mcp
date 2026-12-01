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
- `src/mcp-server.ts` — 20 MCP tools registered via `@modelcontextprotocol/sdk`.
- `src/transports.ts` — `stdio` and `Streamable HTTP` MCP server transports.
- `src/auto-installer.ts` — Safe backup-first config merger for Codex, Antigravity, Trae / Trae CN, Claude, and Cursor.
- `src/gui-wizard.ts` — Localhost Web Setup Wizard (`127.0.0.1`) with CSRF protection.
- `src/dsh-host.ts` & `client/dsh-client.js` — Native DeepSeek Harness (DSH) Host HTTP bridge and `Settings → Local browser` React panel.

## Guidelines

- Keep `client/dsh-client.js` dependency-free beyond `require('react')` and DSH `--dsw-alias-*` CSS theme tokens.
- Never modify user configuration files without creating a timestamped backup first.
- Add or update unit tests under `src/test/` for any new functionality and ensure `npm run build && npm test` passes cleanly.

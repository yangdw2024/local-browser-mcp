# Changelog

All notable changes to **local-browser-mcp** are documented in this file.

## [1.2.2] - 2026-12-31

- **Cross-platform CI fix (`src/agent-bridge.ts`)**: Match `Microsoft\WindowsApps` / `Microsoft/WindowsApps` stub paths across Windows, Linux, and macOS (`3827f4d`), keeping all unit tests green on `ubuntu-latest`.
- **Includes all `v1.2.1` changes (`d4cb9ca`, `3789abd`, `5bd4c3b`)**: ChatGPT Web OAuth 2.1 CIMD + CORS `GET`/`HEAD`/`OPTIONS` + `401` `scope`, default HTTPS port `443`, 30s CDP timeout, Windows `.cmd` shim priority, sidecar platform compatibility self-check + AI cards + sanitized OAuth timeline, and compliant ChatGPT icon.

## [1.2.1] - 2026-12-31

- **ChatGPT Web OAuth/CIMD and gateway compatibility**: Added CIMD, CORS `GET`/`HEAD`/`OPTIONS`, and `401` `WWW-Authenticate` `scope` support; defaulted public tunnel compatibility to port 443.
- **Sidecar compatibility UX**: Added a 30-second CDP timeout, Windows `.cmd` priority, platform compatibility self-check with AI cards, a sanitized OAuth handshake timeline, and a ChatGPT icon with updated documentation.

## [v1.2.0]

- **Per-call browser override (`local_browser_action`)**: Added optional `channel` (`auto` | `chrome` | `edge` | `brave` | `chromium`), `cdp_url`, `profile_mode` (`research` | `managed` | `attach`), and `profile` parameters in `src/agent-bridge.ts` with isolated scoped `LocalBrowserManager` caching so single calls target Edge/Chrome/Brave without mutating `config.json`.
- **Actionable CDP diagnostics (`src/cdp-client.ts`)**: `status` now returns `channel`, `profileMode`, `cdpUrl`, `endpoint`, and `override`; connection failure guidance reports the attempted channel/profileMode/endpoint and lists any detected local `DevToolsActivePort` entries.
- **Official Doubao CLI runner (`doubao`)**: Added `doubao` to `LocalAgentKind`, `detectLocalCliTools()`, `agent_dispatch_task`, and `buildAgentCommandSpec()` using stdin piping (`-p -`), optional `-C` / `--model` / `--effort`, and controlled `--permission-mode ask_risky` (no dangerous bypass flags).
- **Repository governance & redlines compliance**: Synchronized version across `package.json`, `package-lock.json`, `CITATION.cff`, `browser-extension/manifest.json`, `antigravity-plugin/agy-local-browser/plugin.json`, `hub_service.mjs`, and `src/mcp-server.ts`; removed hardcoded local machine paths from `browser-extension/README.md`.

## [v1.1.1]

- **Security fix (`src/security.ts`)**: Added shared `normalizeHostname()` normalization across `evaluateUrlPolicy()`, `matchDomainOrUrlPattern()`, and `matchHostnamePattern()` to strip FQDN trailing root dots (`.`), remove IPv6 literal brackets (`[...]`), and unwrap IPv4-mapped IPv6 literals (`::ffff:a9fe:a9fe` / `::ffff:169.254.169.254`) into canonical IPv4 before checking `METADATA_HOSTS` and allow/deny domain rules. Added AWS IPv6 (`fd00:ec2::254`) and ECS (`169.254.170.2`) metadata hosts plus regression tests.
- **Security governance**: Enabled GitHub Private Vulnerability Reporting and updated `SECURITY.md` supported versions to `v1.1.x`.
- **Chrome & Edge Side Panel Extension (`browser-extension/`)**: Manifest V3 Side Panel control plane (workspace switcher, per-route toggles, Kill Switch, live audit log, URL/passcode copy) plus a universal `<local_tool>` ReAct bridge for web AIs without MCP support (DeepSeek, Doubao, Kimi, Qwen/Tongyi, Gemini, ChatGPT, Claude, Grok, Perplexity, generic fallback).
- **Loopback `/_admin/*` control API extensions**: `/_admin/agent/tools` and `/_admin/agent/call` (in-process InMemory MCP, no public tunnel), plus `chrome-extension://` / `extension://` CORS allowlist for side panel origins.
- **Persistent admin token**: `gateway-secret.json` now stores both OAuth passcode and `adminToken`; new `gateway token [--json]` command prints live tokens and MCP URLs for the side panel pairing flow.
- **Curated Tool Profiles (`/<id>/mcp`)**: aggregate and glob-filter tools from `/agent/mcp`, `/browser/mcp` or any upstream route; managed via `gateway profile list|add|remove`.
- **Web connector onboarding**: `gateway connector chatgpt|claude [--route ...] [--open] [--json]` prints step-by-step MCP connector setup guides for ChatGPT and Claude web.

## [v0.12.1]

- Initial / latest documented release of **local-browser-mcp**: Least-privilege MCP server & DSH bundle connecting AI agents (DSH, Codex, Antigravity, Doubao/Trae, Claude, Cursor) to an isolated Research Profile or your local Chrome/Edge/Brave over CDP — with domain allowlists, write guards, and prompt-injection defense
- Deployed interactive project portal at https://yangdw2024.github.io/local-browser-mcp/
- Standardized CI verification, redlines audit compliance, and OSS governance files.

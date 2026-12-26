![Local Browser MCP connects AI agents to your real local Chrome/Edge browser via CDP](preview.svg)

## v1.1.0 — Web AI Bridge & Tool Profiles

- **`browser-extension/`** — Chrome 114+ / Edge 114+ Manifest V3 Side Panel: gateway control plane + universal `<local_tool>` ReAct bridge for web AIs without MCP support. Serviced by loopback-only `/_admin/*` endpoints (`status`, `workspaces/switch`, `route/toggle`, `kill-switch`, `audit/recent`, `agent/tools`, `agent/call`). Pairing token comes from `local-browser-mcp gateway token`.
- **Tool Profiles** — `gateway.json` optional `toolProfiles[]`: each entry mounts `/<id>/mcp` aggregating tools from `sources` (e.g. `/agent/mcp`), filtered by `includeTools` / `excludeTools` globs (`*`), sharing gateway auth, Kill Switch and audit. CLI: `gateway profile list | add | remove`.
- **Connector onboarding** — `local-browser-mcp gateway connector chatgpt|claude [--route /coding-minimal/mcp] [--open] [--json]` (recipes in `src/recipes/chatgpt-connector.ts`, `claude-connector.ts`).


import {
  renderConnectorMarkdown,
  resolveConnectorEndpoint,
  type ConnectorGuide,
  type ConnectorGuideOptions,
} from "./connector-guide.js";

/**
 * One-click onboarding guide for attaching the local gateway to Claude (Settings → Connectors → Add custom connector).
 * Claude supports remote MCP connectors over HTTP with OAuth (DCR) and whitelists claude.ai/api/mcp/auth_callback.
 */
export function buildClaudeConnectorGuide(opts: ConnectorGuideOptions = {}): ConnectorGuide {
  const { mcpUrl, normalizedRoute, warnings } = resolveConnectorEndpoint(opts);
  const serverName = (opts.serverName || "Local Agent Bridge").trim() || "Local Agent Bridge";
  const authMode = opts.authMode || "oauth";
  const openUrl = "https://claude.ai/settings/connectors";

  const steps: string[] = [
    "Open Claude web and go to Settings → Connectors (direct link: https://claude.ai/settings/connectors).",
    "Click Add custom connector.",
    "Name the connector \"" + serverName + "\" and paste the Remote MCP server URL: " + mcpUrl,
    authMode === "oauth"
      ? "Leave OAuth Client ID / Secret empty — the gateway supports Dynamic Client Registration and completes OAuth 2.1 automatically."
      : authMode === "bearer"
        ? `Paste your gateway bearer token as the API key${opts.bearerToken ? ` (${opts.bearerToken})` : ""}.`
        : "Leave authentication empty (only for a private trusted tunnel).",
    "Click Add, then Connect. Approve the pairing passcode on the local gateway consent page" +
      (opts.passcode ? ` (current passcode: ${opts.passcode})` : "") +
      ".",
    `In a Claude chat, enable the connector from the Search and tools / + menu, then ask Claude to call a tool from ${normalizedRoute} (e.g. local_list_files or local_read_file).`,
  ];

  const notes: string[] = [
    "Claude custom connectors require a Claude plan that includes Connectors (Pro / Max / Team / Enterprise) and a public HTTPS endpoint.",
    "The gateway whitelists Claude's OAuth callback prefixes (https://claude.ai/api/mcp/auth_callback and https://claude.com/api/mcp/auth_callback).",
    "Keep the gateway online with `local-browser-mcp gateway autostart install`.",
    "Claude Desktop can reuse the same connector after it is added on web.",
  ];

  if (authMode === "oauth" && !opts.passcode) {
    notes.push("Run `local-browser-mcp gateway token --json` to read the current OAuth passcode and admin token.");
  }

  const base = {
    client: "claude" as const,
    title: "Claude Web → Local Gateway Connector",
    serverName,
    mcpUrl,
    authMode,
    openUrl,
    steps,
    notes,
    warnings,
  };
  return { ...base, markdown: renderConnectorMarkdown(base) };
}

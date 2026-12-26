import {
  renderConnectorMarkdown,
  resolveConnectorEndpoint,
  type ConnectorGuide,
  type ConnectorGuideOptions,
} from "./connector-guide.js";

/**
 * One-click onboarding guide for attaching the local gateway to ChatGPT (Apps & Connectors / Developer mode).
 * ChatGPT web supports custom remote MCP connectors with OAuth 2.1 (PKCE) or no auth.
 */
export function buildChatGptConnectorGuide(opts: ConnectorGuideOptions = {}): ConnectorGuide {
  const { mcpUrl, normalizedRoute, warnings } = resolveConnectorEndpoint(opts);
  const serverName = (opts.serverName || "Local Agent Bridge").trim() || "Local Agent Bridge";
  const authMode = opts.authMode || "oauth";
  const openUrl = "https://chatgpt.com/#settings/Connectors";

  const steps: string[] = [
    "Open ChatGPT web and go to Settings → Apps & Connectors (direct link: https://chatgpt.com/#settings/Connectors).",
    "Under Advanced settings, toggle Developer mode ON (required to create custom MCP connectors).",
    "Click Create, name the connector \"" + serverName + "\", and paste the MCP server URL: " + mcpUrl,
    authMode === "oauth"
      ? "Choose authentication OAuth (or auto-detect) and click Create. The gateway exposes OAuth 2.1 with Dynamic Client Registration."
      : authMode === "bearer"
        ? `Choose authentication API key / Bearer and paste your gateway bearer token${opts.bearerToken ? ` (${opts.bearerToken})` : ""}.`
        : "Choose authentication None (only recommended behind a trusted private tunnel).",
    "Click Connect. ChatGPT opens the gateway consent page on your local machine (127.0.0.1) where you approve the pairing passcode" +
      (opts.passcode ? ` (current passcode: ${opts.passcode})` : "") +
      ".",
    `After the connector shows as connected, open a new chat, pick the connector from the tools menu, and ask it to call a tool from ${normalizedRoute} (e.g. local_workspace_info or local_list_files).`,
  ];

  const notes: string[] = [
    "The gateway must stay reachable while ChatGPT uses the connector. Install it as a startup task with `local-browser-mcp gateway autostart install`.",
    "Every connector/profile triggers its own OAuth approval; approve each one in the local consent tab.",
    "Use a narrower route such as /coding-minimal/mcp if you want ChatGPT to see only a curated subset of tools.",
    "ChatGPT Desktop / mobile can also use the same connector once it is created on web.",
  ];

  if (authMode === "oauth" && !opts.passcode) {
    notes.push("Run `local-browser-mcp gateway token --json` to read the current OAuth passcode and admin token.");
  }

  const base = {
    client: "chatgpt" as const,
    title: "ChatGPT Web → Local Gateway Connector",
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

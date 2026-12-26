export type ConnectorClient = "chatgpt" | "claude";

export interface ConnectorGuideOptions {
  /** Public HTTPS origin of the gateway (Tailscale Funnel / Cloudflare Tunnel), e.g. https://node.tailnet.ts.net:8443 */
  publicUrl?: string;
  /** Local gateway origin used as fallback when publicUrl is empty, e.g. http://127.0.0.1:8768 */
  localOrigin?: string;
  /** Remote MCP route to attach, e.g. "/agent/mcp" or "/coding-minimal/mcp" (default: "/agent/mcp") */
  route?: string;
  /** Gateway auth mode so the guide can tell the user which auth option to pick */
  authMode?: "oauth" | "bearer" | "none";
  /** Static bearer token when authMode === "bearer" */
  bearerToken?: string;
  /** Connector display name shown in the web AI settings */
  serverName?: string;
  /** Gateway OAuth consent passcode (only shown as a hint — never put into the URL) */
  passcode?: string;
}

export interface ConnectorGuide {
  client: ConnectorClient;
  title: string;
  serverName: string;
  mcpUrl: string;
  authMode: string;
  openUrl: string;
  steps: string[];
  notes: string[];
  warnings: string[];
  markdown: string;
}

export function resolveConnectorEndpoint(opts: ConnectorGuideOptions): {
  mcpUrl: string;
  normalizedRoute: string;
  warnings: string[];
} {
  const warnings: string[] = [];
  const rawRoute = (opts.route || "/agent/mcp").trim();
  const withSlash = rawRoute.startsWith("/") ? rawRoute : `/${rawRoute}`;
  const normalizedRoute = withSlash.endsWith("/mcp") ? withSlash : `${withSlash.replace(/\/+$/, "")}/mcp`;

  const publicUrl = (opts.publicUrl || "").trim().replace(/\/+$/, "");
  const localOrigin = (opts.localOrigin || "http://127.0.0.1:8768").trim().replace(/\/+$/, "");
  let origin = publicUrl;
  if (!origin) {
    origin = localOrigin;
    warnings.push(
      "No publicUrl configured: web connectors on chatgpt.com / claude.ai can only reach a public HTTPS origin (Tailscale Funnel or Cloudflare Tunnel)."
    );
  } else if (!/^https:\/\//i.test(origin)) {
    warnings.push(`publicUrl "${origin}" is not HTTPS. Cloud connectors require a trusted public HTTPS endpoint.`);
  } else if (/^https:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(origin)) {
    warnings.push("publicUrl points to loopback. Cloud connectors cannot reach your local machine through localhost.");
  }
  return { mcpUrl: `${origin}${normalizedRoute}`, normalizedRoute, warnings };
}

export function renderConnectorMarkdown(guide: Omit<ConnectorGuide, "markdown">): string {
  const lines: string[] = [];
  lines.push(`## ${guide.title}`);
  lines.push("");
  lines.push(`- Connector name: \`${guide.serverName}\``);
  lines.push(`- MCP server URL: \`${guide.mcpUrl}\``);
  lines.push(`- Authentication: \`${guide.authMode}\``);
  if (guide.openUrl) lines.push(`- Settings page: ${guide.openUrl}`);
  lines.push("");
  lines.push("### Steps");
  guide.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
  if (guide.notes.length > 0) {
    lines.push("");
    lines.push("### Notes");
    for (const n of guide.notes) lines.push(`- ${n}`);
  }
  if (guide.warnings.length > 0) {
    lines.push("");
    lines.push("### Warnings");
    for (const w of guide.warnings) lines.push(`- ⚠ ${w}`);
  }
  return lines.join("\n");
}

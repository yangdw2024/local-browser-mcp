export type ClientTarget =
  | "dsh"
  | "gemini"
  | "codex"
  | "antigravity"
  | "doubao"
  | "trae"
  | "claude-code"
  | "claude-desktop"
  | "cursor"
  | "all";

export interface SnippetOptions {
  cdpUrl?: string;
  autoLaunch?: boolean;
  downloadDir?: string;
}

function buildArgs(opts: SnippetOptions): string[] {
  const args = ["-y", "local-browser-mcp", "serve"];
  if (opts.cdpUrl && opts.cdpUrl !== "http://127.0.0.1:9222") {
    args.push("--cdp-url", opts.cdpUrl);
  }
  if (opts.autoLaunch) {
    args.push("--auto-launch");
  }
  if (opts.downloadDir) {
    args.push("--download-dir", opts.downloadDir);
  }
  return args;
}

export function renderClientConfig(target: ClientTarget, opts: SnippetOptions = {}): string {
  const args = buildArgs(opts);
  const npxArgsJson = JSON.stringify(args);

  const sections: Record<Exclude<ClientTarget, "all">, string> = {
    dsh: `### DeepSeek Harness (DSH)
Option A — Install directly as a native DSH bundle (recommended):
In DSH chat or Plugin Manager, install package:
  local-browser-mcp

Option B — Custom cordis.patch.yml:
\`\`\`yaml
- insert:
    - id: local-browser-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: local_browser
        transport: stdio
        command: npx
        args: ${npxArgsJson}
        failOnStartupError: false
\`\`\``,

    gemini: `### Gemini Developer Mode (Web & Mobile Connected Apps)
Gemini Developer Mode is a cloud MCP client requiring a **public HTTPS Streamable HTTP** endpoint with **OAuth 2.1 (PKCE S256)**.

Option A — Tailscale Funnel + Built-in OAuth 2.1 (no custom domain needed):
\`\`\`bash
# 1. Start stateless Streamable HTTP MCP with built-in OAuth 2.1 (prints a local passcode)
npx -y local-browser-mcp serve --gemini --public-url https://YOUR_NODE.YOUR_TAILNET.ts.net

# 2. Expose port 8765 over trusted HTTPS
tailscale funnel 8765
\`\`\`
Then open https://gemini.google.com/devmode → **+ Create new** → enter \`https://YOUR_NODE.YOUR_TAILNET.ts.net/mcp\`.

Option B — Cloudflare Named Tunnel + Cloudflare Access Managed OAuth:
\`\`\`bash
npx -y local-browser-mcp serve --http --stateless --port 8765 \\
  --auth cloudflare-access \\
  --cf-team-domain yourteam.cloudflareaccess.com \\
  --cf-access-aud YOUR_APPLICATION_AUD
\`\`\`

Option C — Multi-MCP Gateway (Web/Mobile Gemini controls BOTH your Browser AND Local Workspace/Agents over ONE tunnel & OAuth):
\`\`\`bash
npx -y local-browser-mcp gateway --enable-agent --workspace . --public-url https://YOUR_HOST
# Mounts:
#   https://YOUR_HOST/browser/mcp  -> @LocalBrowser (21 tools)
#   https://YOUR_HOST/agent/mcp    -> @LocalAgent (10 tools: files, commands, async codex/claude dispatch)
\`\`\``,

    codex: `### OpenAI Codex CLI (~/.codex/config.toml)
\`\`\`toml
[mcp_servers.local_browser]
command = "npx"
args = ${npxArgsJson}
\`\`\`
Or via CLI:
\`\`\`bash
codex mcp add local_browser -- npx ${args.join(" ")}
\`\`\``,

    antigravity: `### Antigravity / Gemini MCP Config (~/.gemini/antigravity/mcp_config.json)
\`\`\`json
{
  "mcpServers": {
    "local-browser": {
      "command": "npx",
      "args": ${npxArgsJson}
    }
  }
}
\`\`\``,

    doubao: `### Doubao / Coze / Volcengine Agent & Trae (MCP JSON)
Add as a local stdio MCP server:
\`\`\`json
{
  "mcpServers": {
    "local-browser": {
      "command": "npx",
      "args": ${npxArgsJson}
    }
  }
}
\`\`\`
Or if your Doubao / web agent requires an HTTP MCP endpoint, run:
\`\`\`bash
npx local-browser-mcp serve --http --port 3845
\`\`\`
and point the client to \`http://127.0.0.1:3845/mcp\`.`,

    trae: `### Trae IDE (Settings → MCP → Add Manual JSON)
\`\`\`json
{
  "mcpServers": {
    "local-browser": {
      "command": "npx",
      "args": ${npxArgsJson}
    }
  }
}
\`\`\``,

    "claude-code": `### Claude Code
\`\`\`bash
claude mcp add local-browser -- npx ${args.join(" ")}
\`\`\``,

    "claude-desktop": `### Claude Desktop (claude_desktop_config.json)
\`\`\`json
{
  "mcpServers": {
    "local-browser": {
      "command": "npx",
      "args": ${npxArgsJson}
    }
  }
}
\`\`\``,

    cursor: `### Cursor (.cursor/mcp.json or ~/.cursor/mcp.json)
\`\`\`json
{
  "mcpServers": {
    "local-browser": {
      "command": "npx",
      "args": ${npxArgsJson}
    }
  }
}
\`\`\``,
  };

  if (target === "all") {
    return Object.values(sections).join("\n\n");
  }
  return sections[target];
}

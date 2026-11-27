export type ClientTarget =
  | "dsh"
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

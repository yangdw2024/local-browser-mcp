#!/usr/bin/env node
import {
  discoverBrowserEcosystem,
  launchLocalBrowser,
  resolveBrowserEndpoint,
} from "./browser-launcher.js";
import { normalizeChannel, savePreferences } from "./preferences.js";
import { createDefaultConfig, PACKAGE_VERSION } from "./mcp-server.js";
import { runHttpServer, runStdioServer } from "./transports.js";
import { renderClientConfig, type ClientTarget } from "./setup-snippets.js";
import {
  CLIENT_DEFINITIONS,
  detectManagedClients,
  installForClient,
  uninstallForClient,
  type ManagedClientId,
} from "./auto-installer.js";
import { startGuiWizard } from "./gui-wizard.js";
import type { ServerConfig } from "./types.js";

function parseFlags(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === "-h") {
      flags.help = true;
    } else if (arg === "-v") {
      flags.version = true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function printHelp(): void {
  console.log(`local-browser-mcp v${PACKAGE_VERSION}
Connect any MCP-compatible AI agent (DSH, Codex, Antigravity, Doubao/Trae, Claude, Cursor)
to your real local Chrome / Edge / Brave browser via CDP.

USAGE:
  local-browser-mcp [command] [options]

COMMANDS:
  ui          Open the visual one-click Web Setup Wizard in your browser (easiest!)
  select      Choose preferred local browser (auto | chrome | edge | brave | chromium)
  install     Auto-detect installed AI agents and write MCP config (with automatic backups)
  uninstall   Remove local-browser-mcp from configured AI agents
  launch      Launch your local Chrome/Edge/Brave with --remote-debugging-port enabled
  doctor      Check detected browsers, CDP connectivity, and configured AI agents
  serve       Start the MCP server (default command when omitted)
  setup       Print copy-paste MCP config snippets for all supported agents

OPTIONS (select):
  --channel <name>          auto | chrome | edge | brave | chromium
  --profile-dir <name>      Optional browser profile directory (e.g. "Default", "Profile 18")
  --download-dir <dir>      Optional persistent default download directory

OPTIONS (ui):
  --port <num>              Wizard HTTP port (default: random free port)
  --cdp-url <url>           CDP endpoint URL (default: http://127.0.0.1:9222)
  --no-open                 Do not automatically open the browser

OPTIONS (install / uninstall):
  --clients <a,b>           Comma-separated client IDs (codex,antigravity,trae,trae-cn,claude-desktop,claude-code,cursor)
  --all                     Apply to all supported clients (not only detected ones)
  --cdp-url <url>           Custom CDP URL to write into configs
  --dry-run                 Preview changes without writing files

OPTIONS (serve):
  --cdp-url <url>           CDP endpoint URL (default: http://127.0.0.1:9222)
  --auto-launch             Automatically launch a local browser if CDP is not running
  --channel <name>          Browser channel: chrome | edge | brave | chromium
  --browser-path <path>     Explicit path to browser executable
  --user-data-dir <dir>     Persistent user data directory for auto-launch
  --profile-dir <name>      Profile directory name (e.g. "Default", "Profile 1")
  --download-dir <dir>      Default directory for browser_download (default: cwd)
  --http                    Run Streamable HTTP MCP server instead of stdio
  --port <num>              HTTP listen port when --http is set (default: 3845)
  --host <addr>             HTTP listen host when --http is set (default: 127.0.0.1)

OPTIONS (launch):
  --port <num>              Remote debugging port (default: 9222)
  --channel <name>          chrome | edge | brave | chromium
  --browser-path <path>     Explicit browser binary path
  --user-data-dir <dir>     Custom user data dir (default: ~/.local-browser-mcp/profiles/<channel>)
  --use-default-profile     Attempt to use the browser's default profile (close browser first)
  --url <url>               Initial URL to open

EXAMPLES:
  local-browser-mcp ui
  local-browser-mcp install
  local-browser-mcp launch --channel chrome
  local-browser-mcp doctor
  local-browser-mcp serve --auto-launch
`);
}

function resolveTargetClients(
  flags: Record<string, string | boolean>,
  mode: "install" | "uninstall"
): ManagedClientId[] {
  const validIds = new Set<string>(CLIENT_DEFINITIONS.map((d) => d.id));
  if (typeof flags.clients === "string") {
    const requested = flags.clients
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const id of requested) {
      if (!validIds.has(id)) {
        throw new Error(`Unknown client id "${id}". Supported: ${[...validIds].join(", ")}`);
      }
    }
    return requested as ManagedClientId[];
  }
  const detected = detectManagedClients();
  if (flags.all) {
    return detected.map((c) => c.id);
  }
  if (mode === "uninstall") {
    return detected.filter((c) => c.configured).map((c) => c.id);
  }
  return detected.filter((c) => c.detected || c.configured).map((c) => c.id);
}

async function main(): Promise<void> {
  const { positional, flags } = parseFlags(process.argv.slice(2));

  if (flags.version) {
    console.log(PACKAGE_VERSION);
    return;
  }
  if (flags.help) {
    printHelp();
    return;
  }

  const command = positional[0] ?? "serve";

  if (command === "help") {
    printHelp();
    return;
  }

  if (command === "ui" || command === "wizard") {
    const port = typeof flags.port === "string" ? Number(flags.port) : 0;
    const cdpUrl = typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : undefined;
    await startGuiWizard({
      port,
      cdpUrl,
      openBrowser: flags["no-open"] ? false : true,
    });
    return;
  }

  if (command === "install") {
    const targets = resolveTargetClients(flags, "install");
    if (targets.length === 0) {
      console.log(
        JSON.stringify(
          {
            results: [],
            message:
              "No supported AI agent installations were auto-detected. Pass --clients codex,cursor or --all, or run `local-browser-mcp ui`.",
          },
          null,
          2
        )
      );
      return;
    }
    const results = targets.map((id) =>
      installForClient(id, {
        cdpUrl: typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : undefined,
        downloadDir: typeof flags["download-dir"] === "string" ? flags["download-dir"] : undefined,
        autoLaunch: true,
        dryRun: Boolean(flags["dry-run"]),
      })
    );
    console.log(JSON.stringify({ results }, null, 2));
    return;
  }

  if (command === "uninstall") {
    const targets = resolveTargetClients(flags, "uninstall");
    const results = targets.map((id) =>
      uninstallForClient(id, {
        dryRun: Boolean(flags["dry-run"]),
      })
    );
    console.log(JSON.stringify({ results }, null, 2));
    return;
  }

  if (command === "select") {
    const channelRaw = typeof flags.channel === "string" ? flags.channel : positional[1];
    if (!channelRaw) {
      const ecosystem = await discoverBrowserEcosystem();
      console.log(JSON.stringify(ecosystem, null, 2));
      return;
    }
    const prefs = savePreferences({
      preferredChannel: normalizeChannel(channelRaw),
      ...(typeof flags["profile-dir"] === "string" ? { preferredProfile: flags["profile-dir"] } : {}),
      ...(typeof flags["download-dir"] === "string" ? { downloadDir: flags["download-dir"] } : {}),
    });
    console.log(JSON.stringify({ saved: true, preferences: prefs }, null, 2));
    return;
  }

  if (command === "doctor") {
    const cdpUrl = typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : "http://127.0.0.1:9222";
    const ecosystem = await discoverBrowserEcosystem(cdpUrl);
    const endpoint = await resolveBrowserEndpoint(cdpUrl, ecosystem.preferences.preferredChannel, 2500);
    const clients = detectManagedClients();
    console.log(
      JSON.stringify(
        {
          version: PACKAGE_VERSION,
          platform: process.platform,
          node: process.version,
          cdpUrl,
          cdpReachable: Boolean(endpoint),
          preferences: ecosystem.preferences,
          connectedBrowser: endpoint
            ? {
                source: endpoint.source,
                browserHint: endpoint.browserHint,
                channel: endpoint.channel,
                wsUrl: endpoint.wsUrl,
              }
            : null,
          detectedBrowsers: ecosystem.browsers,
          clients: clients.map((c) => ({
            id: c.id,
            name: c.name,
            detected: c.detected,
            configured: c.configured,
            configPath: c.configPath,
          })),
          nextStep: endpoint
            ? "Ready! Your local browser is reachable."
            : "Open chrome://inspect/#remote-debugging (or edge://inspect/#remote-debugging) and enable remote debugging, or run `local-browser-mcp ui`.",
        },
        null,
        2
      )
    );
    return;
  }

  if (command === "launch") {
    const port = typeof flags.port === "string" ? Number(flags.port) : 9222;
    const result = await launchLocalBrowser({
      port,
      channel: typeof flags.channel === "string" ? (flags.channel as ServerConfig["browserChannel"]) : undefined,
      browserPath: typeof flags["browser-path"] === "string" ? flags["browser-path"] : undefined,
      userDataDir: typeof flags["user-data-dir"] === "string" ? flags["user-data-dir"] : undefined,
      profileDirectory: typeof flags["profile-dir"] === "string" ? flags["profile-dir"] : undefined,
      useDefaultProfile: Boolean(flags["use-default-profile"]),
      startUrl: typeof flags.url === "string" ? flags.url : undefined,
    });
    console.log(
      JSON.stringify(
        {
          status: "ready",
          cdpUrl: result.cdpUrl,
          executablePath: result.executablePath,
          userDataDir: result.userDataDir,
          pid: result.pid,
          browser: result.version.Browser,
        },
        null,
        2
      )
    );
    return;
  }

  if (command === "setup") {
    const client = (typeof flags.client === "string" ? flags.client : "all") as ClientTarget;
    const validClients: ClientTarget[] = [
      "dsh",
      "codex",
      "antigravity",
      "doubao",
      "trae",
      "claude-code",
      "claude-desktop",
      "cursor",
      "all",
    ];
    if (!validClients.includes(client)) {
      console.error(`Unknown client "${client}". Supported: ${validClients.join(", ")}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      renderClientConfig(client, {
        cdpUrl: typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : undefined,
        autoLaunch: Boolean(flags["auto-launch"]),
        downloadDir: typeof flags["download-dir"] === "string" ? flags["download-dir"] : undefined,
      })
    );
    return;
  }

  if (command === "serve") {
    const config = createDefaultConfig({
      cdpUrl: typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : undefined,
      autoLaunch: flags["auto-launch"] === true ? true : undefined,
      browserChannel:
        typeof flags.channel === "string" ? (flags.channel as ServerConfig["browserChannel"]) : undefined,
      browserPath: typeof flags["browser-path"] === "string" ? flags["browser-path"] : undefined,
      userDataDir: typeof flags["user-data-dir"] === "string" ? flags["user-data-dir"] : undefined,
      profileDirectory: typeof flags["profile-dir"] === "string" ? flags["profile-dir"] : undefined,
      downloadDir: typeof flags["download-dir"] === "string" ? flags["download-dir"] : undefined,
      port: typeof flags.port === "string" ? Number(flags.port) : undefined,
      host: typeof flags.host === "string" ? flags.host : undefined,
    });

    if (flags.http) {
      await runHttpServer(config);
    } else {
      await runStdioServer(config);
    }
    return;
  }

  console.error(`Unknown command: "${command}". Run \`local-browser-mcp --help\` for usage.`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`[local-browser-mcp] Fatal error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

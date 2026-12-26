#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildRecoveryGuidance,
  discoverBrowserEcosystem,
  launchLocalBrowser,
  resolveBrowserEndpoint,
} from "./browser-launcher.js";
import { loadPreferences, normalizeChannel, normalizeProfileMode, savePreferences } from "./preferences.js";
import { getDefaultSecurityPolicy } from "./security.js";
import { LocalBrowserManager } from "./cdp-client.js";
import { askGeminiWeb } from "./recipes/gemini.js";
import { connectGeminiDevMode } from "./recipes/gemini-devmode.js";
import { buildChatGptConnectorGuide } from "./recipes/chatgpt-connector.js";
import { buildClaudeConnectorGuide } from "./recipes/claude-connector.js";
import {
  getBundledSkillsRoot,
  installBundledSkills,
  listBundledSkills,
  readBundledSkill,
  type SkillInstallTarget,
} from "./skill-installer.js";
import { createDefaultConfig, PACKAGE_VERSION, resolveHttpAuthConfig } from "./mcp-server.js";
import {
  getDefaultOAuthSecretPath,
  loadPersistedAdminToken,
  loadPersistedPasscode,
  resolveAllowedRedirectPrefixes,
} from "./oauth.js";
import { runHttpServer, runStdioServer } from "./transports.js";
import {
  getDefaultGatewayConfigPath,
  initSampleGatewayConfig,
  loadGatewayConfig,
  normalizeProfileSourceRoute,
  readGatewayPidRecord,
  startMcpGateway,
} from "./gateway.js";
import { renderClientConfig, type ClientTarget } from "./setup-snippets.js";
import {
  CLIENT_DEFINITIONS,
  detectManagedClients,
  installForClient,
  uninstallForClient,
  type ManagedClientId,
} from "./auto-installer.js";
import { startGuiWizard } from "./gui-wizard.js";
import { checkAdapter, initAdapter, listAdapters, runAdapter } from "./adapters.js";
import { getAutostartStatus, installAutostart, uninstallAutostart } from "./autostart.js";
import type { HttpAuthMode, SecurityMode, ServerConfig, WritePolicy } from "./types.js";

const VALUE_FLAGS = new Set([
  "cdp-url",
  "channel",
  "profile-mode",
  "profile-dir",
  "download-dir",
  "mode",
  "write-policy",
  "allow-evaluate",
  "allow",
  "deny",
  "port",
  "host",
  "browser-path",
  "user-data-dir",
  "url",
  "auth",
  "public-url",
  "auth-token",
  "auth-passcode",
  "oauth-client-id",
  "oauth-client-secret",
  "oauth-clients",
  "oauth-redirect-prefix",
  "cf-access-aud",
  "cf-team-domain",
  "config",
  "workspace",
  "clients",
  "client",
  "target",
  "dir",
  "app-name",
  "timeout",
  "passcode",
  "selector",
  "ref",
  "tab",
  "text",
  "max-chars",
  "out",
  "limit",
  "reason",
  "url-contains",
  "qr-selector",
  "ttl-sec",
  "timeout-ms",
  "stage",
  "name",
  "arg",
  "security-mode",
  "id",
  "label",
  "sources",
  "include",
  "exclude",
  "enabled",
  "route",
]);

function parseFlags(argv: string[]): {
  positional: string[];
  flags: Record<string, string | boolean>;
  multiFlags: Record<string, string[]>;
} {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const multiFlags: Record<string, string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        const key = arg.slice(2, eq);
        const val = arg.slice(eq + 1);
        flags[key] = val;
        (multiFlags[key] ??= []).push(val);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (VALUE_FLAGS.has(key) && next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          (multiFlags[key] ??= []).push(next);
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
  return { positional, flags, multiFlags };
}

function printHelp(): void {
  console.log(`local-browser-mcp v${PACKAGE_VERSION}
Connect any MCP-compatible AI agent (DSH, Codex, Antigravity, Doubao/Trae, Claude, Cursor)
to your real local Chrome / Edge / Brave browser via CDP.

USAGE:
  local-browser-mcp [command] [options]

COMMANDS:
  ui          Open the visual one-click Web Setup Wizard in your browser (easiest!)
  select      Choose preferred local browser & profile mode (research | managed | attach)
  security    View or update least-privilege security policy (domain allowlist/denylist, writePolicy)
  install     Auto-detect installed AI agents and write MCP config (with automatic backups)
  uninstall   Remove local-browser-mcp from configured AI agents
  launch      Launch an isolated Research Profile (or managed browser) with CDP enabled
  doctor      Check detected browsers, Chrome/Edge 136+ CDP status, security policy, and clients
  serve       Start the MCP server (default command when omitted)
  gateway     Start path-routed Multi-MCP Gateway (OAuth 2.1 + /browser/mcp + /agent/mcp + upstreams)
  ask         Query logged-in Gemini Web in 1 deterministic call with 0 local LLM tokens
  open        Navigate to URL in local/research browser (--json)
  read        Extract text, DOM snapshot, or links from active tab (--json)
  click       Click element by CSS selector or ref under write-policy guardrails (--json)
  type        Type text into element under write-policy guardrails (--json)
  screenshot  Capture PNG screenshot of tab (--json)
  network     Read captured network requests (--json)
  tabs        List open browser tabs (--json)
  wait-for-human  Two-stage QR / human verification handoff (--begin / --complete --json)
  adapter     Manage local read-only Site Adapters (list | init | check | test --json)
  devmode-connect  One-click deterministic setup of Gemini Developer Mode custom MCP app via CDP
  antigravity Install, check, or remove the Antigravity 2.0 native plugin (Sidecar + MCP + Skill)
  skill       List, inspect, or install bundled agent skills (gemini-local-control)
  setup       Print copy-paste MCP config snippets for all supported agents (incl. Gemini)

OPTIONS (select):
  --channel <name>          auto | chrome | edge | brave | chromium
  --profile-mode <mode>     research (isolated, recommended) | managed | attach
  --profile-dir <name>      Optional browser profile directory (e.g. "Default", "Profile 18")
  --download-dir <dir>      Optional persistent default download directory

OPTIONS (security):
  --mode <mode>             standard | research-strict | custom
  --write-policy <policy>   read-only | confirm-cross-origin | allow-allowlisted | unrestricted
  --allow-evaluate <bool>   true | false (default: false)
  --allow <domains>         Comma-separated allowlist domains (e.g. "*.wiley.com,*.acs.org")
  --deny <domains>          Comma-separated denylist domains

OPTIONS (launch):
  --port <num>              Remote debugging port (default: 9222)
  --channel <name>          chrome | edge | brave | chromium
  --research                Launch isolated Research Browser Profile (default)
  --managed                 Launch general managed profile instead of research profile
  --browser-path <path>     Explicit browser binary path
  --user-data-dir <dir>     Custom user data dir
  --use-default-profile     Attempt to use the browser's default profile (close browser first)
  --url <url>               Initial URL to open

OPTIONS (serve):
  --cdp-url <url>           CDP endpoint URL (default: http://127.0.0.1:9222)
  --auto-launch             Automatically launch isolated Research browser if CDP is not running
  --research                Enforce strict Research Profile isolation
  --security-mode <mode>    standard | research-strict | custom
  --write-policy <policy>   read-only | confirm-cross-origin | allow-allowlisted | unrestricted
  --channel <name>          Browser channel: chrome | edge | brave | chromium
  --browser-path <path>     Explicit path to browser executable
  --user-data-dir <dir>     Persistent user data directory for auto-launch
  --profile-dir <name>      Profile directory name (e.g. "Default", "Profile 1")
  --download-dir <dir>      Default directory for browser_download (default: cwd)
  --http                    Run Streamable HTTP MCP server instead of stdio
  --stateless               Stateless Streamable HTTP (returns 405 on GET /mcp; best for cloud tunnels)
  --gemini                  Gemini Developer Mode preset (--http --stateless --auth oauth --port 8765)
  --auth <mode>             none | bearer | oauth | cloudflare-access
  --public-url <https://..> Public HTTPS origin for OAuth 2.1 issuer & resource metadata
  --auth-token <token>      Static Bearer token (when --auth bearer)
  --auth-passcode <code>    Local consent passcode (when --auth oauth; auto-generated if omitted)
  --oauth-client-id <id>    Optional manual OAuth client_id for Gemini manual credentials
  --oauth-client-secret <s> Optional manual OAuth client_secret
  --cf-access-aud <aud>     Cloudflare Access Application AUD (when --auth cloudflare-access)
  --cf-team-domain <domain> Cloudflare Zero Trust team domain (e.g. myteam.cloudflareaccess.com)
  --port <num>              HTTP listen port when --http is set (default: 3845, or 8765 with --gemini)
  --host <addr>             HTTP listen host when --http is set (default: 127.0.0.1)

OPTIONS (gateway):
  gateway init              Create sample ~/.local-browser-mcp/gateway.json
  gateway token [--json]    Print live admin token, OAuth passcode and MCP URLs for the control plane
  gateway profile list|add|remove [--id <id> --sources /agent/mcp --include local_* --exclude x --label ...]
                            Manage tool profiles (curated /<id>/mcp routes exposing filtered tool subsets)
  gateway connector chatgpt|claude [--route /agent/mcp] [--name "..."] [--open] [--json]
                            One-click onboarding guide for ChatGPT / Claude remote MCP connectors
  --config <path>           Path to gateway.json (default: ~/.local-browser-mcp/gateway.json)
  --enable-agent            Opt-in: mount Local Workspace Executor & Async Agent Bridge at /agent/mcp
  --workspace <dir>         Confined workspace root directory for /agent/mcp (default: cwd)
  --port <num>              Gateway listen port (default: 8765)
  --host <addr>             Gateway listen host (default: 127.0.0.1)
  --auth <mode>             oauth | cloudflare-access | bearer | none (default: oauth)
  --oauth-clients <list>    Comma-separated OAuth redirect presets: gemini,chatgpt,claude
  --oauth-redirect-prefix   Comma-separated extra trusted HTTPS OAuth redirect URI prefixes
  --public-url <https://..> Public HTTPS origin of Cloudflare Tunnel or Tailscale Funnel

OPTIONS (ask):
  local-browser-mcp ask "<prompt>" [--reuse] [--close] [--timeout 90000] [--json]

OPTIONS (antigravity):
  local-browser-mcp antigravity install [--dir <path>]
  local-browser-mcp antigravity status [--dir <path>]
  local-browser-mcp antigravity uninstall [--dir <path>]

OPTIONS (skill):
  local-browser-mcp skill list
  local-browser-mcp skill install [--target dsh|agents|all]
  local-browser-mcp skill show [gemini-local-control]
  local-browser-mcp skill path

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

function emitJsonOk(data: unknown): void {
  console.log(JSON.stringify({ ok: true, data }, null, 2));
}

function emitJsonErr(code: string, message: string, hint = ""): void {
  console.log(JSON.stringify({ ok: false, error: { code, message, hint } }, null, 2));
}

function buildCliBrowserManager(flags: Record<string, string | boolean>): LocalBrowserManager {
  const securityOverride: Partial<{ mode: SecurityMode; writePolicy: WritePolicy }> = {};
  if (typeof flags["security-mode"] === "string") {
    securityOverride.mode = flags["security-mode"] as SecurityMode;
  }
  if (typeof flags["write-policy"] === "string") {
    securityOverride.writePolicy = flags["write-policy"] as WritePolicy;
  }
  const config = createDefaultConfig({
    cdpUrl: typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : undefined,
    autoLaunch: flags["no-auto-launch"] === true ? false : true,
    profileMode: flags.research === true ? "research" : undefined,
    browserChannel: typeof flags.channel === "string" ? (flags.channel as ServerConfig["browserChannel"]) : undefined,
    downloadDir: typeof flags["download-dir"] === "string" ? flags["download-dir"] : undefined,
    security: Object.keys(securityOverride).length > 0 ? securityOverride : undefined,
  });
  return new LocalBrowserManager(config);
}

function parseKeyValPairs(rawList: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of rawList) {
    const eq = item.indexOf("=");
    if (eq > 0) {
      out[item.slice(0, eq).trim()] = item.slice(eq + 1);
    }
  }
  return out;
}

async function main(): Promise<void> {
  const { positional, flags, multiFlags } = parseFlags(process.argv.slice(2));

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
    if (!channelRaw && typeof flags["profile-mode"] !== "string") {
      const ecosystem = await discoverBrowserEcosystem();
      console.log(JSON.stringify(ecosystem, null, 2));
      return;
    }
    const prefs = savePreferences({
      ...(channelRaw ? { preferredChannel: normalizeChannel(channelRaw) } : {}),
      ...(typeof flags["profile-mode"] === "string"
        ? { profileMode: normalizeProfileMode(flags["profile-mode"]) }
        : {}),
      ...(typeof flags["profile-dir"] === "string" ? { preferredProfile: flags["profile-dir"] } : {}),
      ...(typeof flags["download-dir"] === "string" ? { downloadDir: flags["download-dir"] } : {}),
    });
    console.log(JSON.stringify({ saved: true, preferences: prefs }, null, 2));
    return;
  }

  if (command === "security") {
    const current = loadPreferences();
    const hasMut =
      typeof flags.mode === "string" ||
      typeof flags["write-policy"] === "string" ||
      typeof flags["allow-evaluate"] === "string" ||
      typeof flags.allow === "string" ||
      typeof flags.deny === "string";

    if (!hasMut) {
      console.log(JSON.stringify({ security: current.security ?? getDefaultSecurityPolicy() }, null, 2));
      return;
    }

    const patch: Record<string, unknown> = {};
    if (typeof flags.mode === "string") patch.mode = flags.mode as SecurityMode;
    if (typeof flags["write-policy"] === "string") patch.writePolicy = flags["write-policy"] as WritePolicy;
    if (typeof flags["allow-evaluate"] === "string") patch.allowEvaluate = flags["allow-evaluate"] === "true";
    if (typeof flags.allow === "string") {
      patch.allowlist = flags.allow
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (typeof flags.deny === "string") {
      patch.denylist = flags.deny
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
    const updated = savePreferences({ security: patch as never });
    console.log(JSON.stringify({ saved: true, security: updated.security }, null, 2));
    return;
  }

  if (command === "doctor") {
    const cdpUrl = typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : "http://127.0.0.1:9222";
    const ecosystem = await discoverBrowserEcosystem(cdpUrl);
    const endpoint = await resolveBrowserEndpoint(cdpUrl, ecosystem.preferences.preferredChannel, 2500);
    const clients = detectManagedClients();
    const payload = {
      version: PACKAGE_VERSION,
      platform: process.platform,
      node: process.version,
      cdpUrl,
      cdpReachable: Boolean(endpoint),
      preferences: ecosystem.preferences,
      securityPolicy: ecosystem.preferences.security ?? getDefaultSecurityPolicy(),
      connectedBrowser: endpoint
        ? {
            source: endpoint.source,
            profileMode: endpoint.profileMode ?? ecosystem.preferences.profileMode ?? "research",
            browserHint: endpoint.browserHint,
            channel: endpoint.channel,
            wsUrl: endpoint.wsUrl,
          }
        : null,
      detectedBrowsers: ecosystem.browsers,
      diagnostics: ecosystem.diagnostics,
      clients: clients.map((c) => ({
        id: c.id,
        name: c.name,
        detected: c.detected,
        configured: c.configured,
        configPath: c.configPath,
      })),
      nextStep: endpoint
        ? "Ready! Your local browser is reachable."
        : buildRecoveryGuidance(cdpUrl, ecosystem.preferences.preferredChannel),
    };
    if (flags.json) {
      emitJsonOk(payload);
    } else {
      console.log(JSON.stringify(payload, null, 2));
    }
    return;
  }

  if (command === "launch") {
    const port = typeof flags.port === "string" ? Number(flags.port) : 9222;
    const profileMode = flags["use-default-profile"]
      ? "attach"
      : flags.managed
        ? "managed"
        : "research";
    const result = await launchLocalBrowser({
      port,
      channel: typeof flags.channel === "string" ? (flags.channel as ServerConfig["browserChannel"]) : undefined,
      browserPath: typeof flags["browser-path"] === "string" ? flags["browser-path"] : undefined,
      userDataDir: typeof flags["user-data-dir"] === "string" ? flags["user-data-dir"] : undefined,
      profileMode,
      profileDirectory: typeof flags["profile-dir"] === "string" ? flags["profile-dir"] : undefined,
      useDefaultProfile: Boolean(flags["use-default-profile"]),
      startUrl: typeof flags.url === "string" ? flags.url : undefined,
    });
    console.log(
      JSON.stringify(
        {
          status: "ready",
          profileMode,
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
      "gemini",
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

  if (command === "skill") {
    const sub = positional[1] ?? "list";

    if (sub === "path") {
      console.log(getBundledSkillsRoot());
      return;
    }

    if (sub === "list") {
      const skills = listBundledSkills();
      console.log(
        JSON.stringify(
          {
            skillsRoot: getBundledSkillsRoot(),
            skills: skills.map((s) => ({
              name: s.name,
              description: s.description,
              filePath: s.filePath,
            })),
          },
          null,
          2
        )
      );
      return;
    }

    if (sub === "show") {
      const targetName = positional[2] || "gemini-local-control";
      const doc = readBundledSkill(targetName);
      if (!doc) {
        console.error(`Bundled skill "${targetName}" not found.`);
        process.exitCode = 1;
        return;
      }
      console.log(doc.content);
      return;
    }

    if (sub === "install") {
      const rawTarget = typeof flags.target === "string" ? flags.target : "all";
      if (rawTarget !== "dsh" && rawTarget !== "agents" && rawTarget !== "all") {
        console.error(`Invalid --target "${rawTarget}". Supported: dsh, agents, all`);
        process.exitCode = 1;
        return;
      }
      const installed = installBundledSkills({ target: rawTarget as SkillInstallTarget });
      console.log(
        JSON.stringify(
          {
            status: "installed",
            target: rawTarget,
            installed,
          },
          null,
          2
        )
      );
      return;
    }

    console.error(`Unknown skill subcommand "${sub}". Supported: list, install, show, path`);
    process.exitCode = 1;
    return;
  }

  if (command === "devmode-connect") {
    const mcpUrl = typeof flags.url === "string" ? flags.url : positional[1] || "";
    const passcode = typeof flags.passcode === "string" ? flags.passcode : "";
    const appName = typeof flags["app-name"] === "string" ? flags["app-name"] : undefined;
    const cdpWsUrl = typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : undefined;
    const timeoutMs = typeof flags.timeout === "string" ? Number(flags.timeout) : undefined;
    if (!mcpUrl) {
      console.error('Usage: local-browser-mcp devmode-connect --url "https://<host>/agent/mcp" --passcode "<code>" [--app-name "<name>"] [--json]');
      process.exitCode = 1;
      return;
    }
    const result = await connectGeminiDevMode({ mcpUrl, passcode, appName, cdpWsUrl, timeoutMs });
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else if (result.ok) {
      console.log(`[ok] Connected Gemini DevMode app "${result.appName}" -> ${result.mcpUrl}`);
      console.log(`Steps: ${result.steps.join(" -> ")}`);
    } else {
      console.error(`[error] ${result.error || result.needsManualStep || "DevMode connect failed"}`);
      console.error(`Steps: ${result.steps.join(" -> ")}`);
    }
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (command === "tabs") {
    const manager = buildCliBrowserManager(flags);
    try {
      const tabs = await manager.listTabs();
      if (flags.json) emitJsonOk({ count: tabs.length, tabs });
      else console.log(JSON.stringify({ count: tabs.length, tabs }, null, 2));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (flags.json) emitJsonErr("tabs_failed", msg, "Run 'local-browser-mcp doctor --json' to verify browser CDP.");
      else console.error(msg);
      process.exitCode = 1;
    } finally {
      manager.dispose();
    }
    return;
  }

  if (command === "open") {
    const url = typeof flags.url === "string" ? flags.url : positional[1];
    if (!url) {
      const msg = "Usage: local-browser-mcp open <url> [--tab <id>] [--new-tab] [--json]";
      if (flags.json) emitJsonErr("invalid_args", msg, "Provide an http/https URL.");
      else console.error(msg);
      process.exitCode = 2;
      return;
    }
    const manager = buildCliBrowserManager(flags);
    try {
      const res = await manager.navigate(url, {
        tabId: typeof flags.tab === "string" ? flags.tab : undefined,
        newTab: Boolean(flags["new-tab"]),
      });
      if (flags.json) emitJsonOk(res);
      else console.log(JSON.stringify(res, null, 2));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (flags.json) emitJsonErr("open_failed", msg, "Verify URL passes security policy (not in denylist).");
      else console.error(msg);
      process.exitCode = 1;
    } finally {
      manager.dispose();
    }
    return;
  }

  if (command === "read") {
    const mode = typeof flags.mode === "string" ? flags.mode : "text";
    const tabId = typeof flags.tab === "string" ? flags.tab : undefined;
    const manager = buildCliBrowserManager(flags);
    try {
      let res: unknown;
      if (mode === "snapshot") {
        res = await manager.snapshot(tabId);
      } else if (mode === "links") {
        res = await manager.extractLinks({ tabId });
      } else {
        const maxChars = typeof flags["max-chars"] === "string" ? Number(flags["max-chars"]) : undefined;
        res = await manager.extractText({ tabId, maxChars });
      }
      if (flags.json) emitJsonOk(res);
      else console.log(JSON.stringify(res, null, 2));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (flags.json) emitJsonErr("read_failed", msg, "Ensure target tab is open and allowed by policy.");
      else console.error(msg);
      process.exitCode = 1;
    } finally {
      manager.dispose();
    }
    return;
  }

  if (command === "click") {
    const selector = typeof flags.selector === "string" ? flags.selector : positional[1];
    const ref = typeof flags.ref === "string" ? Number(flags.ref) : undefined;
    if (!selector && (ref === undefined || !Number.isFinite(ref))) {
      const msg = "Usage: local-browser-mcp click <selector> [--tab <id>] [--confirm-write] [--json]";
      if (flags.json) emitJsonErr("invalid_args", msg, "Provide CSS selector or --ref.");
      else console.error(msg);
      process.exitCode = 2;
      return;
    }
    const manager = buildCliBrowserManager(flags);
    try {
      const res = await manager.click({
        tabId: typeof flags.tab === "string" ? flags.tab : undefined,
        selector,
        ref,
        confirmWrite: Boolean(flags["confirm-write"]),
      });
      if (flags.json) emitJsonOk(res);
      else console.log(JSON.stringify(res, null, 2));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (flags.json) emitJsonErr("click_failed", msg, "Pass --confirm-write if cross-origin write guard requires confirmation.");
      else console.error(msg);
      process.exitCode = 1;
    } finally {
      manager.dispose();
    }
    return;
  }

  if (command === "type") {
    const selector = typeof flags.selector === "string" ? flags.selector : positional[1];
    const text = typeof flags.text === "string" ? flags.text : positional.slice(2).join(" ");
    const ref = typeof flags.ref === "string" ? Number(flags.ref) : undefined;
    if ((!selector && (ref === undefined || !Number.isFinite(ref))) || !text) {
      const msg = "Usage: local-browser-mcp type <selector> <text> [--tab <id>] [--submit] [--confirm-write] [--json]";
      if (flags.json) emitJsonErr("invalid_args", msg, "Provide selector/ref and text.");
      else console.error(msg);
      process.exitCode = 2;
      return;
    }
    const manager = buildCliBrowserManager(flags);
    try {
      const tabId = typeof flags.tab === "string" ? flags.tab : undefined;
      const res = await manager.type({
        tabId,
        selector,
        ref,
        text,
        clearFirst: Boolean(flags.clear),
        confirmWrite: Boolean(flags["confirm-write"]),
      });
      const submitted = Boolean(flags.submit);
      if (submitted) {
        await manager.press({
          tabId: res.tabId,
          key: "Enter",
          confirmWrite: Boolean(flags["confirm-write"]),
        });
      }
      const out = submitted ? { ...res, submitted: true } : res;
      if (flags.json) emitJsonOk(out);
      else console.log(JSON.stringify(out, null, 2));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (flags.json) emitJsonErr("type_failed", msg, "Check selector and write policy.");
      else console.error(msg);
      process.exitCode = 1;
    } finally {
      manager.dispose();
    }
    return;
  }

  if (command === "screenshot") {
    const manager = buildCliBrowserManager(flags);
    try {
      const shot = await manager.screenshot({
        tabId: typeof flags.tab === "string" ? flags.tab : undefined,
        fullPage: Boolean(flags["full-page"]),
      });
      let outPath: string | null = null;
      if (typeof flags.out === "string" && flags.out.trim()) {
        outPath = path.resolve(flags.out.trim());
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, Buffer.from(shot.dataBase64, "base64"));
      }
      const payload = outPath
        ? { tabId: shot.tabId, mimeType: shot.mimeType, outPath, bytes: Buffer.from(shot.dataBase64, "base64").length }
        : shot;
      if (flags.json) emitJsonOk(payload);
      else console.log(JSON.stringify(payload, null, 2));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (flags.json) emitJsonErr("screenshot_failed", msg, "Ensure browser CDP is active.");
      else console.error(msg);
      process.exitCode = 1;
    } finally {
      manager.dispose();
    }
    return;
  }

  if (command === "network") {
    const manager = buildCliBrowserManager(flags);
    try {
      const limit = typeof flags.limit === "string" ? Number(flags.limit) : 50;
      const res = await manager.getNetwork({
        tabId: typeof flags.tab === "string" ? flags.tab : undefined,
        limit,
      });
      if (flags.json) emitJsonOk(res);
      else console.log(JSON.stringify(res, null, 2));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (flags.json) emitJsonErr("network_failed", msg, "Ensure browser CDP is active.");
      else console.error(msg);
      process.exitCode = 1;
    } finally {
      manager.dispose();
    }
    return;
  }

  if (command === "wait-for-human") {
    const stage: "begin" | "complete" | undefined = flags.begin
      ? "begin"
      : flags.complete
        ? "complete"
        : typeof flags.stage === "string" && (flags.stage === "begin" || flags.stage === "complete")
          ? flags.stage
          : undefined;
    const manager = buildCliBrowserManager(flags);
    try {
      const res = await manager.waitForHuman({
        tabId: typeof flags.tab === "string" ? flags.tab : undefined,
        reason: typeof flags.reason === "string" ? flags.reason : undefined,
        urlContains: typeof flags["url-contains"] === "string" ? flags["url-contains"] : undefined,
        selector: typeof flags.selector === "string" ? flags.selector : undefined,
        qrSelector: typeof flags["qr-selector"] === "string" ? flags["qr-selector"] : undefined,
        ttlSec: typeof flags["ttl-sec"] === "string" ? Number(flags["ttl-sec"]) : undefined,
        outPath: typeof flags.out === "string" ? flags.out : undefined,
        timeoutMs: typeof flags["timeout-ms"] === "string" ? Number(flags["timeout-ms"]) : undefined,
        nonBlocking: Boolean(flags["non-blocking"]),
        stage,
      });
      if (flags.json) emitJsonOk(res);
      else console.log(JSON.stringify(res, null, 2));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (flags.json) emitJsonErr("wait_for_human_failed", msg, "Check tab and CDP connection.");
      else console.error(msg);
      process.exitCode = 1;
    } finally {
      manager.dispose();
    }
    return;
  }

  if (command === "adapter") {
    const sub = positional[1] ?? "list";
    const dir = typeof flags.dir === "string" ? flags.dir : undefined;
    const policy = loadPreferences().security ?? getDefaultSecurityPolicy();
    try {
      if (sub === "list") {
        const res = listAdapters({ dir });
        if (flags.json) emitJsonOk(res);
        else console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (sub === "autostart") {
      const action = (positional[2] || "status").toLowerCase();
      try {
        let res: unknown;
        if (action === "install" || action === "enable") {
          res = installAutostart({
            configPath: typeof flags.config === "string" ? flags.config : undefined,
            dryRun: Boolean(flags["dry-run"]),
          });
        } else if (action === "uninstall" || action === "disable") {
          res = uninstallAutostart({ dryRun: Boolean(flags["dry-run"]) });
        } else if (action === "status") {
          res = getAutostartStatus();
        } else {
          throw new Error(`Unknown autostart action "${action}". Use status | install | uninstall.`);
        }
        if (flags.json) emitJsonOk(res);
        else console.log(JSON.stringify(res, null, 2));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (flags.json) emitJsonErr("autostart_failed", msg);
        else console.error(msg);
        process.exitCode = 1;
      }
      return;
    }

    if (sub === "init") {
        const name = typeof flags.name === "string" ? flags.name : positional[2];
        if (!name) {
          throw new Error("Usage: local-browser-mcp adapter init <name> [--url <template>] [--domain <host>] [--mode cdp-extract|fetch-json]");
        }
        const res = initAdapter({
          name,
          urlTemplate: typeof flags.url === "string" ? flags.url : undefined,
          domain: typeof flags.domain === "string" ? flags.domain : undefined,
          mode: flags.mode === "fetch-json" ? "fetch-json" : "cdp-extract",
          dir,
          force: Boolean(flags.force),
          policy,
        });
        if (flags.json) emitJsonOk(res);
        else console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (sub === "check") {
        const target = typeof flags.name === "string" ? flags.name : positional[2];
        if (!target) {
          throw new Error("Usage: local-browser-mcp adapter check <name-or-path>");
        }
        const res = checkAdapter(target, { dir, policy });
        if (!res.valid) {
          if (flags.json) emitJsonErr("adapter_invalid", res.errors.join("; "), "Fix schema or security policy violations.");
          else console.error(JSON.stringify(res, null, 2));
          process.exitCode = 1;
          return;
        }
        if (flags.json) emitJsonOk(res);
        else console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (sub === "test" || sub === "run") {
        const target = typeof flags.name === "string" ? flags.name : positional[2];
        if (!target) {
          throw new Error("Usage: local-browser-mcp adapter test <name> [--arg key=val] [--dry-run]");
        }
        const argPairs = [
          ...(multiFlags.arg ?? []),
          ...positional.slice(3).filter((s) => s.includes("=")),
        ];
        const args = parseKeyValPairs(argPairs);
        const dryRun = Boolean(flags["dry-run"]);
        const checked = checkAdapter(target, { dir, policy });
        const needsBrowser = !dryRun && checked.spec?.mode === "cdp-extract";
        const manager = needsBrowser ? buildCliBrowserManager(flags) : undefined;
        try {
          const res = await runAdapter({ nameOrPath: target, args, dir, policy, dryRun, manager });
          if (!res.ok) {
            if (flags.json) emitJsonErr("adapter_run_failed", res.error ?? "Adapter execution failed");
            else console.error(JSON.stringify(res, null, 2));
            process.exitCode = 1;
            return;
          }
          if (flags.json) emitJsonOk(res);
          else console.log(JSON.stringify(res, null, 2));
        } finally {
          manager?.dispose();
        }
        return;
      }
      throw new Error(`Unknown adapter subcommand "${sub}". Use list | init | check | test | run.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (flags.json) emitJsonErr("adapter_error", msg, "Run 'local-browser-mcp adapter list --json'.");
      else console.error(msg);
      process.exitCode = 1;
    }
    return;
  }

  if (command === "ask") {
    const prompt = positional.slice(1).join(" ").trim();
    if (!prompt) {
      console.error('Usage: local-browser-mcp ask "<prompt>" [--reuse] [--close] [--timeout 90000] [--json]');
      process.exitCode = 1;
      return;
    }
    const config = createDefaultConfig({
      cdpUrl: typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : undefined,
      browserChannel:
        typeof flags.channel === "string" ? (flags.channel as ServerConfig["browserChannel"]) : undefined,
      autoLaunch: flags["auto-launch"] === true ? true : undefined,
    });
    const manager = new LocalBrowserManager(config);
    try {
      const res = await askGeminiWeb(manager, {
        prompt,
        newChat: flags.reuse === true ? false : true,
        closeTab: flags.close === true,
        timeoutMs: typeof flags.timeout === "string" ? Number(flags.timeout) : undefined,
        wrapUntrusted: false,
      });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(res.response);
      }
    } finally {
      manager.dispose();
    }
    return;
  }

  if (command === "gateway") {
    const sub = positional[1];
    const configPath =
      typeof flags.config === "string" ? flags.config : getDefaultGatewayConfigPath();

    if (sub === "autostart") {
      const action = (positional[2] || "status").toLowerCase();
      try {
        let res: unknown;
        if (action === "install" || action === "enable") {
          res = installAutostart({
            configPath: typeof flags.config === "string" ? flags.config : undefined,
            dryRun: Boolean(flags["dry-run"]),
          });
        } else if (action === "uninstall" || action === "disable") {
          res = uninstallAutostart({ dryRun: Boolean(flags["dry-run"]) });
        } else if (action === "status") {
          res = getAutostartStatus();
        } else {
          throw new Error(`Unknown autostart action "${action}". Use status | install | uninstall.`);
        }
        if (flags.json) emitJsonOk(res);
        else console.log(JSON.stringify(res, null, 2));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (flags.json) emitJsonErr("autostart_failed", msg);
        else console.error(msg);
        process.exitCode = 1;
      }
      return;
    }

    if (sub === "token") {
      const fileCfg = loadGatewayConfig(configPath);
      const pidRec = readGatewayPidRecord();
      const secretPath = fileCfg.auth?.oauthSecretPath || getDefaultOAuthSecretPath();
      const adminToken = pidRec?.adminToken ?? loadPersistedAdminToken(secretPath);
      const passcode = loadPersistedPasscode(secretPath);
      const port = pidRec?.port ?? fileCfg.port ?? 8765;
      const host = pidRec?.host ?? fileCfg.host ?? "127.0.0.1";
      const publicUrl = pidRec?.publicUrl ?? fileCfg.publicUrl ?? fileCfg.auth?.publicUrl ?? "";
      const out = {
        running: Boolean(pidRec),
        pid: pidRec?.pid ?? null,
        port,
        host,
        adminToken: adminToken ?? null,
        passcode: passcode ?? null,
        publicUrl: publicUrl || null,
        agentMcpUrl: publicUrl ? `${publicUrl.replace(/\/+$/, "")}/agent/mcp` : `http://${host}:${port}/agent/mcp`,
        browserMcpUrl: publicUrl ? `${publicUrl.replace(/\/+$/, "")}/browser/mcp` : `http://${host}:${port}/browser/mcp`,
      };
      if (flags.json) emitJsonOk(out);
      else console.log(JSON.stringify(out, null, 2));
      return;
    }

    if (sub === "profile" || sub === "profiles") {
      const action = (positional[2] || "list").toLowerCase();
      try {
        const raw = fs.existsSync(configPath)
          ? (JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>)
          : {};
        const existing = Array.isArray(raw.toolProfiles)
          ? ([...(raw.toolProfiles as Array<Record<string, unknown>>)] as Array<Record<string, unknown>>)
          : [];
        const splitList = (value: unknown): string[] | undefined => {
          if (typeof value === "string") {
            const parts = value.split(",").map((s) => s.trim()).filter(Boolean);
            return parts.length > 0 ? parts : [];
          }
          if (Array.isArray(value)) {
            const parts = value.map((s) => String(s).trim()).filter(Boolean);
            return parts.length > 0 ? parts : undefined;
          }
          return undefined;
        };

        if (action === "list") {
          const pidRec = readGatewayPidRecord();
          const rawPublic = typeof raw.publicUrl === "string" ? raw.publicUrl : "";
          const publicUrl = (pidRec?.publicUrl || rawPublic).replace(/\/+$/, "");
          const port = pidRec?.port ?? (Number(raw.port) || 8768);
          const host = pidRec?.host || String(raw.host || "127.0.0.1");
          const base = publicUrl || `http://${host}:${port}`;
          const profiles = existing.map((p) => {
            const id = String(p.id || "").toLowerCase();
            return {
              id,
              label: String(p.label || id),
              enabled: p.enabled !== false,
              sources: Array.isArray(p.sources) ? p.sources : ["/agent/mcp"],
              includeTools: Array.isArray(p.includeTools) ? p.includeTools : [],
              excludeTools: Array.isArray(p.excludeTools) ? p.excludeTools : [],
              url: `${base}/${id}/mcp`,
            };
          });
          const out = { configPath, profiles };
          if (flags.json) emitJsonOk(out);
          else if (profiles.length === 0) console.log("No tool profiles configured.");
          else console.log(JSON.stringify(profiles, null, 2));
          return;
        }

        if (action === "add" || action === "set") {
          const id = String(typeof flags.id === "string" ? flags.id : positional[3] || "").trim().toLowerCase();
          if (!id) {
            throw new Error(
              "Profile id required. Usage: local-browser-mcp gateway profile add <id> [--sources /agent/mcp] [--include local_*,agent_*] [--exclude tool_x] [--label \"Coding Minimal\"]"
            );
          }
          const existingProfile = existing.find((p) => String(p.id || "").toLowerCase() === id);
          const rawSources = splitList(flags.sources) ?? (Array.isArray(existingProfile?.sources) ? existingProfile!.sources as string[] : ["/agent/mcp"]);
          const profile: Record<string, unknown> = {
            ...(existingProfile ?? {}),
            id,
            label: typeof flags.label === "string" ? flags.label : String(existingProfile?.label || `Tool Profile (${id})`),
            enabled: typeof flags.enabled === "boolean" ? flags.enabled : flags.enabled === undefined ? existingProfile?.enabled !== false : flags.enabled !== "false",
            sources: rawSources.map((s) => normalizeProfileSourceRoute(String(s))),
            ...(splitList(flags.include) ? { includeTools: splitList(flags.include) } : {}),
            ...(splitList(flags.exclude) ? { excludeTools: splitList(flags.exclude) } : {}),
          };
          if (!splitList(flags.include) && existingProfile?.includeTools) profile.includeTools = existingProfile.includeTools;
          if (!splitList(flags.exclude) && existingProfile?.excludeTools) profile.excludeTools = existingProfile.excludeTools;
          const idx = existing.findIndex((p) => String(p.id || "").toLowerCase() === id);
          if (idx >= 0) existing[idx] = profile;
          else existing.push(profile);
          raw.toolProfiles = existing;
          fs.mkdirSync(path.dirname(configPath), { recursive: true });
          fs.writeFileSync(configPath, JSON.stringify(raw, null, 2) + "\n", "utf8");
          const out = {
            ok: true,
            configPath,
            profile,
            note: "Restart the gateway process to apply the new /<id>/mcp profile route.",
          };
          if (flags.json) emitJsonOk(out);
          else console.log(JSON.stringify(out, null, 2));
          return;
        }

        if (action === "remove" || action === "rm") {
          const id = String(typeof flags.id === "string" ? flags.id : positional[3] || "").trim().toLowerCase();
          if (!id) throw new Error("Profile id required. Usage: local-browser-mcp gateway profile remove <id>");
          const next = existing.filter((p) => String(p.id || "").toLowerCase() !== id);
          if (next.length === existing.length) throw new Error(`Tool profile "${id}" not found.`);
          raw.toolProfiles = next;
          fs.writeFileSync(configPath, JSON.stringify(raw, null, 2) + "\n", "utf8");
          const out = { ok: true, removed: id, configPath, note: "Restart the gateway process to apply." };
          if (flags.json) emitJsonOk(out);
          else console.log(JSON.stringify(out, null, 2));
          return;
        }

        throw new Error(`Unknown profile action "${action}". Use list | add | remove.`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (flags.json) emitJsonErr("profile_failed", msg);
        else console.error(msg);
        process.exitCode = 1;
        return;
      }
    }

    if (sub === "connector") {
      try {
        const fileCfg = loadGatewayConfig(configPath);
        const pidRec = readGatewayPidRecord();
        const publicUrl = pidRec?.publicUrl || fileCfg.publicUrl || fileCfg.auth?.publicUrl || "";
        const port = pidRec?.port ?? fileCfg.port ?? 8768;
        const host = pidRec?.host ?? fileCfg.host ?? "127.0.0.1";
        const secretPath = fileCfg.auth?.oauthSecretPath || getDefaultOAuthSecretPath();
        const passcode = loadPersistedPasscode(secretPath) || fileCfg.auth?.oauthPasscode || "";
        const clientRaw = (positional[2] || "chatgpt").toLowerCase();
        const authRaw = fileCfg.auth?.mode === "bearer" || fileCfg.auth?.mode === "none" ? fileCfg.auth.mode : "oauth";
        const common = {
          publicUrl,
          localOrigin: `http://${host}:${port}`,
          route: typeof flags.route === "string" ? flags.route : "/agent/mcp",
          authMode: authRaw as "oauth" | "bearer" | "none",
          bearerToken: fileCfg.auth?.bearerToken,
          serverName: typeof flags.name === "string" ? flags.name : undefined,
          passcode,
        };
        const guide =
          clientRaw === "chatgpt" || clientRaw === "openai"
            ? buildChatGptConnectorGuide(common)
            : clientRaw === "claude" || clientRaw === "anthropic"
              ? buildClaudeConnectorGuide(common)
              : null;
        if (!guide) throw new Error(`Unknown connector client "${clientRaw}". Use chatgpt | claude.`);
        if (flags.open) {
          try {
            if (process.platform === "win32") {
              spawn("cmd", ["/c", "start", "", guide.openUrl], { detached: true, stdio: "ignore" }).unref();
            } else if (process.platform === "darwin") {
              spawn("open", [guide.openUrl], { detached: true, stdio: "ignore" }).unref();
            } else {
              spawn("xdg-open", [guide.openUrl], { detached: true, stdio: "ignore" }).unref();
            }
          } catch {
            // best effort browser open
          }
        }
        if (flags.json) emitJsonOk(guide);
        else console.log(guide.markdown);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (flags.json) emitJsonErr("connector_failed", msg);
        else console.error(msg);
        process.exitCode = 1;
      }
      return;
    }

    if (sub === "init") {
      const created = initSampleGatewayConfig(configPath);
      console.log(
        JSON.stringify(
          {
            status: "created",
            configPath: created,
            nextStep:
              "Edit upstreams in gateway.json (set enabled: true for any extra stdio MCPs), then run `local-browser-mcp gateway --public-url https://YOUR_HOST`.",
          },
          null,
          2
        )
      );
      return;
    }

    const fileCfg = loadGatewayConfig(configPath);
    const authMode =
      (typeof flags.auth === "string" ? (flags.auth as HttpAuthMode) : undefined) ??
      fileCfg.auth?.mode ??
      "oauth";

    const cliOAuthClients =
      typeof flags["oauth-clients"] === "string"
        ? flags["oauth-clients"].split(",").map((s) => s.trim()).filter(Boolean)
        : [];
    const cliRedirectPrefixes =
      typeof flags["oauth-redirect-prefix"] === "string"
        ? flags["oauth-redirect-prefix"].split(",").map((s) => s.trim()).filter(Boolean)
        : [];
    const extraAllowedRedirects = resolveAllowedRedirectPrefixes({
      clients: cliOAuthClients,
      extraPrefixes: cliRedirectPrefixes,
    });
    const mergedRedirectPrefixes = [
      ...(fileCfg.auth?.allowedRedirectPrefixes ?? []),
      ...extraAllowedRedirects,
    ];

    const auth = resolveHttpAuthConfig({
      ...fileCfg.auth,
      mode: authMode,
      allowedRedirectPrefixes: mergedRedirectPrefixes.length > 0 ? [...new Set(mergedRedirectPrefixes)] : undefined,
      publicUrl:
        typeof flags["public-url"] === "string"
          ? flags["public-url"]
          : fileCfg.auth?.publicUrl ?? fileCfg.publicUrl,
      bearerToken:
        typeof flags["auth-token"] === "string" ? flags["auth-token"] : fileCfg.auth?.bearerToken,
      oauthPasscode:
        typeof flags["auth-passcode"] === "string"
          ? flags["auth-passcode"]
          : fileCfg.auth?.oauthPasscode,
      oauthClientId:
        typeof flags["oauth-client-id"] === "string"
          ? flags["oauth-client-id"]
          : fileCfg.auth?.oauthClientId,
      oauthClientSecret:
        typeof flags["oauth-client-secret"] === "string"
          ? flags["oauth-client-secret"]
          : fileCfg.auth?.oauthClientSecret,
      cfAccessAud:
        typeof flags["cf-access-aud"] === "string"
          ? flags["cf-access-aud"]
          : fileCfg.auth?.cfAccessAud,
      cfTeamDomain:
        typeof flags["cf-team-domain"] === "string"
          ? flags["cf-team-domain"]
          : fileCfg.auth?.cfTeamDomain,
    });

    await startMcpGateway(
      {
        port: typeof flags.port === "string" ? Number(flags.port) : fileCfg.port ?? 8765,
        host: typeof flags.host === "string" ? flags.host : fileCfg.host ?? "127.0.0.1",
        publicUrl: auth.publicUrl,
        mountBrowser: fileCfg.mountBrowser ?? true,
        mountAgent: flags["enable-agent"] === true ? true : Boolean(fileCfg.mountAgent),
        legacyRootAlias: Boolean(fileCfg.legacyRootAlias),
        agentWorkspace:
          typeof flags.workspace === "string"
            ? flags.workspace
            : fileCfg.agentWorkspace || process.cwd(),
        workspaces: fileCfg.workspaces,
        activeWorkspaceId: fileCfg.activeWorkspaceId,
        maxConcurrentHeavy: fileCfg.maxConcurrentHeavy,
        toolAnnotationMode: fileCfg.toolAnnotationMode,
        notifier: fileCfg.notifier,
        tasksStorePath: fileCfg.tasksStorePath,
        configPath,
        auth,
        upstreams: fileCfg.upstreams ?? [],
        toolProfiles: fileCfg.toolProfiles,
      },
      {
        cdpUrl: typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : undefined,
        autoLaunch: flags["auto-launch"] === true ? true : undefined,
        profileMode: flags.research === true ? "research" : undefined,
        downloadDir: typeof flags["download-dir"] === "string" ? flags["download-dir"] : undefined,
      }
    );
    return;
  }

  if (command === "serve") {
    const geminiPreset = flags.gemini === true;
    const useHttp = flags.http === true || geminiPreset;
    const stateless = flags.stateless === true || geminiPreset;
    const defaultAuthMode: HttpAuthMode | undefined =
      typeof flags.auth === "string"
        ? (flags.auth as HttpAuthMode)
        : geminiPreset
          ? "oauth"
          : undefined;

    const securityOverride: Partial<{ mode: SecurityMode; writePolicy: WritePolicy }> = {};
    if (typeof flags["security-mode"] === "string") {
      securityOverride.mode = flags["security-mode"] as SecurityMode;
    }
    if (typeof flags["write-policy"] === "string") {
      securityOverride.writePolicy = flags["write-policy"] as WritePolicy;
    }

    const serveRedirectPrefixes = resolveAllowedRedirectPrefixes({
      clients:
        typeof flags["oauth-clients"] === "string"
          ? flags["oauth-clients"].split(",").map((s) => s.trim()).filter(Boolean)
          : [],
      extraPrefixes:
        typeof flags["oauth-redirect-prefix"] === "string"
          ? flags["oauth-redirect-prefix"].split(",").map((s) => s.trim()).filter(Boolean)
          : [],
    });

    const httpAuth = resolveHttpAuthConfig({
      mode: defaultAuthMode,
      allowedRedirectPrefixes: serveRedirectPrefixes.length > 0 ? serveRedirectPrefixes : undefined,
      publicUrl: typeof flags["public-url"] === "string" ? flags["public-url"] : undefined,
      bearerToken: typeof flags["auth-token"] === "string" ? flags["auth-token"] : undefined,
      oauthPasscode: typeof flags["auth-passcode"] === "string" ? flags["auth-passcode"] : undefined,
      oauthClientId: typeof flags["oauth-client-id"] === "string" ? flags["oauth-client-id"] : undefined,
      oauthClientSecret:
        typeof flags["oauth-client-secret"] === "string" ? flags["oauth-client-secret"] : undefined,
      cfAccessAud: typeof flags["cf-access-aud"] === "string" ? flags["cf-access-aud"] : undefined,
      cfTeamDomain: typeof flags["cf-team-domain"] === "string" ? flags["cf-team-domain"] : undefined,
    });

    const config = createDefaultConfig({
      cdpUrl: typeof flags["cdp-url"] === "string" ? flags["cdp-url"] : undefined,
      autoLaunch: flags["auto-launch"] === true ? true : undefined,
      profileMode: flags.research === true ? "research" : undefined,
      browserChannel:
        typeof flags.channel === "string" ? (flags.channel as ServerConfig["browserChannel"]) : undefined,
      browserPath: typeof flags["browser-path"] === "string" ? flags["browser-path"] : undefined,
      userDataDir: typeof flags["user-data-dir"] === "string" ? flags["user-data-dir"] : undefined,
      profileDirectory: typeof flags["profile-dir"] === "string" ? flags["profile-dir"] : undefined,
      downloadDir: typeof flags["download-dir"] === "string" ? flags["download-dir"] : undefined,
      port:
        typeof flags.port === "string"
          ? Number(flags.port)
          : geminiPreset
            ? 8765
            : undefined,
      host: typeof flags.host === "string" ? flags.host : undefined,
      security: Object.keys(securityOverride).length > 0 ? securityOverride : undefined,
      stateless,
      remoteHttp: useHttp,
      httpAuth,
    });

    if (useHttp) {
      await runHttpServer(config);
    } else {
      await runStdioServer(config);
    }
    return;
  }

  if (command === "antigravity") {
    const sub = positional[1] || "install";
    const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const srcPlugin = path.join(pkgRoot, "antigravity-plugin", "agy-local-browser");
    const targetDir =
      typeof flags.dir === "string"
        ? path.resolve(flags.dir)
        : path.join(os.homedir(), ".gemini", "config", "plugins", "agy-local-browser");

    if (sub === "status") {
      const installed = fs.existsSync(path.join(targetDir, "plugin.json"));
      console.log(
        JSON.stringify(
          {
            plugin: "agy-local-browser",
            version: PACKAGE_VERSION,
            installed,
            targetDir,
          },
          null,
          2
        )
      );
      return;
    }

    if (sub === "uninstall") {
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
        console.log(`[ok] Removed Antigravity plugin: ${targetDir}`);
      } else {
        console.log(`[skip] Antigravity plugin not installed: ${targetDir}`);
      }
      return;
    }

    if (sub !== "install") {
      throw new Error(`Unknown antigravity subcommand "${sub}". Use install | status | uninstall.`);
    }

    if (!fs.existsSync(path.join(srcPlugin, "plugin.json"))) {
      throw new Error(`Bundled Antigravity plugin not found: ${srcPlugin}`);
    }

    fs.mkdirSync(targetDir, { recursive: true });
    fs.cpSync(srcPlugin, targetDir, { recursive: true, force: true });
    console.log(`[ok] Installed agy-local-browser v${PACKAGE_VERSION} -> ${targetDir}`);
    console.log("Restart Antigravity (or reload plugins) and open the 'Local Browser' Aux Pane.");
    return;
  }

  if (flags.json) {
    emitJsonErr("unknown_command", `Unknown command: "${command}".`, "Run 'local-browser-mcp --help' for usage.");
  } else {
    console.error(`Unknown command: "${command}". Run \`local-browser-mcp --help\` for usage.`);
  }
  process.exitCode = 1;
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  if (process.argv.includes("--json")) {
    emitJsonErr("fatal_error", msg, "Run 'local-browser-mcp doctor --json' to diagnose environment.");
  } else {
    console.error(`[local-browser-mcp] Fatal error: ${msg}`);
  }
  process.exit(1);
});

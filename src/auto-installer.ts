import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type ManagedClientId =
  | "codex"
  | "antigravity"
  | "trae"
  | "trae-cn"
  | "claude-desktop"
  | "claude-code"
  | "cursor";

export interface ManagedClientInfo {
  id: ManagedClientId;
  name: string;
  zhName: string;
  format: "json" | "toml";
  configPath: string;
  detectPaths: string[];
  detected: boolean;
  configured: boolean;
  configExists: boolean;
  note: string;
}

export interface InstallClientOptions {
  cdpUrl?: string;
  autoLaunch?: boolean;
  downloadDir?: string;
  dryRun?: boolean;
  /** Override configPath for testing */
  overridePath?: string;
}

export interface InstallActionResult {
  clientId: ManagedClientId;
  name: string;
  configPath: string;
  action: "installed" | "updated" | "uninstalled" | "unchanged" | "error";
  backupPath?: string;
  message: string;
}

export interface ClientDefinition {
  id: ManagedClientId;
  name: string;
  zhName: string;
  format: "json" | "toml";
  serverKey: string;
  note: string;
  resolvePaths: (env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform) => {
    configPath: string;
    detectPaths: string[];
  };
}

function getAppData(env: NodeJS.ProcessEnv, home: string): string {
  return env.APPDATA || path.join(home, "AppData", "Roaming");
}

function getLocalAppData(env: NodeJS.ProcessEnv, home: string): string {
  return env.LOCALAPPDATA || path.join(home, "AppData", "Local");
}

export const CLIENT_DEFINITIONS: ClientDefinition[] = [
  {
    id: "codex",
    name: "OpenAI Codex CLI",
    zhName: "OpenAI Codex CLI",
    format: "toml",
    serverKey: "local_browser",
    note: "~/.codex/config.toml",
    resolvePaths: (_env, home) => {
      const dir = path.join(home, ".codex");
      const cfg = path.join(dir, "config.toml");
      return { configPath: cfg, detectPaths: [cfg, dir] };
    },
  },
  {
    id: "antigravity",
    name: "Antigravity (Gemini)",
    zhName: "Antigravity (Gemini)",
    format: "json",
    serverKey: "local-browser",
    note: "~/.gemini/antigravity/mcp_config.json",
    resolvePaths: (_env, home) => {
      const dir = path.join(home, ".gemini", "antigravity");
      const cfg = path.join(dir, "mcp_config.json");
      return { configPath: cfg, detectPaths: [cfg, dir, path.join(home, ".gemini")] };
    },
  },
  {
    id: "trae",
    name: "Trae IDE (International)",
    zhName: "Trae 国际版（豆包系 IDE）",
    format: "json",
    serverKey: "local-browser",
    note: "Trae User/mcp.json",
    resolvePaths: (env, home, platform) => {
      if (platform === "win32") {
        const dir = path.join(getAppData(env, home), "Trae", "User");
        const cfg = path.join(dir, "mcp.json");
        return {
          configPath: cfg,
          detectPaths: [cfg, dir, path.join(getLocalAppData(env, home), "Programs", "Trae")],
        };
      }
      if (platform === "darwin") {
        const dir = path.join(home, "Library", "Application Support", "Trae", "User");
        const cfg = path.join(dir, "mcp.json");
        return { configPath: cfg, detectPaths: [cfg, dir, "/Applications/Trae.app"] };
      }
      const dir = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "Trae", "User");
      return { configPath: path.join(dir, "mcp.json"), detectPaths: [dir] };
    },
  },
  {
    id: "trae-cn",
    name: "Trae CN (Doubao IDE)",
    zhName: "Trae 国内版（豆包 IDE）",
    format: "json",
    serverKey: "local-browser",
    note: "Trae CN User/mcp.json",
    resolvePaths: (env, home, platform) => {
      if (platform === "win32") {
        const dir = path.join(getAppData(env, home), "Trae CN", "User");
        const cfg = path.join(dir, "mcp.json");
        return {
          configPath: cfg,
          detectPaths: [cfg, dir, path.join(getLocalAppData(env, home), "Programs", "Trae CN")],
        };
      }
      if (platform === "darwin") {
        const dir = path.join(home, "Library", "Application Support", "Trae CN", "User");
        const cfg = path.join(dir, "mcp.json");
        return { configPath: cfg, detectPaths: [cfg, dir, "/Applications/Trae CN.app"] };
      }
      const dir = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "Trae CN", "User");
      return { configPath: path.join(dir, "mcp.json"), detectPaths: [dir] };
    },
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    zhName: "Claude 桌面端",
    format: "json",
    serverKey: "local-browser",
    note: "claude_desktop_config.json",
    resolvePaths: (env, home, platform) => {
      if (platform === "win32") {
        const dir = path.join(getAppData(env, home), "Claude");
        return { configPath: path.join(dir, "claude_desktop_config.json"), detectPaths: [dir] };
      }
      if (platform === "darwin") {
        const dir = path.join(home, "Library", "Application Support", "Claude");
        return {
          configPath: path.join(dir, "claude_desktop_config.json"),
          detectPaths: [dir, "/Applications/Claude.app"],
        };
      }
      const dir = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "Claude");
      return { configPath: path.join(dir, "claude_desktop_config.json"), detectPaths: [dir] };
    },
  },
  {
    id: "claude-code",
    name: "Claude Code CLI",
    zhName: "Claude Code CLI",
    format: "json",
    serverKey: "local-browser",
    note: "~/.claude.json",
    resolvePaths: (_env, home) => {
      const cfg = path.join(home, ".claude.json");
      return { configPath: cfg, detectPaths: [cfg, path.join(home, ".claude")] };
    },
  },
  {
    id: "cursor",
    name: "Cursor",
    zhName: "Cursor",
    format: "json",
    serverKey: "local-browser",
    note: "~/.cursor/mcp.json",
    resolvePaths: (_env, home) => {
      const dir = path.join(home, ".cursor");
      const cfg = path.join(dir, "mcp.json");
      return { configPath: cfg, detectPaths: [cfg, dir] };
    },
  },
];

export function buildServerArgs(opts: InstallClientOptions = {}): string[] {
  const args = ["-y", "local-browser-mcp", "serve"];
  if (opts.autoLaunch !== false) {
    args.push("--auto-launch");
  }
  if (opts.cdpUrl && opts.cdpUrl !== "http://127.0.0.1:9222") {
    args.push("--cdp-url", opts.cdpUrl);
  }
  if (opts.downloadDir) {
    args.push("--download-dir", opts.downloadDir);
  }
  return args;
}

function pathExists(p: string): boolean {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

function isJsonConfigured(filePath: string, serverKey: string): boolean {
  if (!pathExists(filePath)) return false;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
    return Boolean(parsed?.mcpServers && Object.prototype.hasOwnProperty.call(parsed.mcpServers, serverKey));
  } catch {
    return false;
  }
}

function isTomlConfigured(filePath: string, serverKey: string): boolean {
  if (!pathExists(filePath)) return false;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const re = new RegExp(`^\\s*\\[mcp_servers\\.${escapeRegExp(serverKey)}\\]\\s*$`, "m");
    return re.test(raw);
  } catch {
    return false;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function createBackup(filePath: string): string | undefined {
  if (!pathExists(filePath)) return undefined;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = `${filePath}.bak.${stamp}`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

export function detectManagedClients(
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
  platform: NodeJS.Platform = process.platform
): ManagedClientInfo[] {
  return CLIENT_DEFINITIONS.map((def) => {
    const { configPath, detectPaths } = def.resolvePaths(env, home, platform);
    const configExists = pathExists(configPath);
    const detected = detectPaths.some((p) => pathExists(p));
    const configured =
      def.format === "json"
        ? isJsonConfigured(configPath, def.serverKey)
        : isTomlConfigured(configPath, def.serverKey);

    return {
      id: def.id,
      name: def.name,
      zhName: def.zhName,
      format: def.format,
      configPath,
      detectPaths,
      detected,
      configured,
      configExists,
      note: def.note,
    };
  });
}

export function mergeJsonMcpConfig(
  existingContent: string | null,
  serverKey: string,
  args: string[]
): { content: string; existed: boolean } {
  let root: Record<string, unknown> = {};
  if (existingContent !== null && existingContent.trim() !== "") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existingContent);
    } catch (err) {
      throw new Error(
        `Existing JSON file is malformed and will not be overwritten: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Existing JSON config root must be an object.");
    }
    root = parsed as Record<string, unknown>;
  }

  const servers =
    root.mcpServers && typeof root.mcpServers === "object" && !Array.isArray(root.mcpServers)
      ? ({ ...(root.mcpServers as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  const existed = Object.prototype.hasOwnProperty.call(servers, serverKey);
  servers[serverKey] = {
    command: "npx",
    args,
  };
  root.mcpServers = servers;

  return {
    content: JSON.stringify(root, null, 2) + "\n",
    existed,
  };
}

export function removeJsonMcpConfig(
  existingContent: string,
  serverKey: string
): { content: string; removed: boolean } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(existingContent);
  } catch (err) {
    throw new Error(
      `Existing JSON file is malformed and will not be modified: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { content: existingContent, removed: false };
  }
  const root = parsed as Record<string, unknown>;
  if (!root.mcpServers || typeof root.mcpServers !== "object" || Array.isArray(root.mcpServers)) {
    return { content: existingContent, removed: false };
  }
  const servers = root.mcpServers as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(servers, serverKey)) {
    return { content: existingContent, removed: false };
  }
  delete servers[serverKey];
  return {
    content: JSON.stringify(root, null, 2) + "\n",
    removed: true,
  };
}

export function mergeTomlMcpConfig(
  existingContent: string | null,
  serverKey: string,
  args: string[]
): { content: string; existed: boolean } {
  const argsToml = JSON.stringify(args);
  const block = [
    `[mcp_servers.${serverKey}]`,
    `command = "npx"`,
    `args = ${argsToml}`,
  ].join("\n");

  if (!existingContent || existingContent.trim() === "") {
    return { content: block + "\n", existed: false };
  }

  const lines = existingContent.replace(/\r\n/g, "\n").split("\n");
  const headerRe = new RegExp(`^\\s*\\[mcp_servers\\.${escapeRegExp(serverKey)}\\]\\s*$`);
  const anyTableRe = /^\s*\[[^\]]+\]\s*$/;

  const startIdx = lines.findIndex((line) => headerRe.test(line));
  if (startIdx === -1) {
    const trimmed = existingContent.replace(/\r\n/g, "\n").replace(/\s+$/, "");
    return { content: `${trimmed}\n\n${block}\n`, existed: false };
  }

  let endIdx = startIdx + 1;
  while (endIdx < lines.length && !anyTableRe.test(lines[endIdx])) {
    endIdx++;
  }

  const before = lines.slice(0, startIdx);
  const after = lines.slice(endIdx);
  const merged = [...before, ...block.split("\n"), ...(after.length > 0 ? ["", ...after] : [])];
  const normalized = merged.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "") + "\n";
  return { content: normalized, existed: true };
}

export function removeTomlMcpConfig(
  existingContent: string,
  serverKey: string
): { content: string; removed: boolean } {
  const lines = existingContent.replace(/\r\n/g, "\n").split("\n");
  const headerRe = new RegExp(`^\\s*\\[mcp_servers\\.${escapeRegExp(serverKey)}\\]\\s*$`);
  const anyTableRe = /^\s*\[[^\]]+\]\s*$/;

  const startIdx = lines.findIndex((line) => headerRe.test(line));
  if (startIdx === -1) {
    return { content: existingContent, removed: false };
  }

  let endIdx = startIdx + 1;
  while (endIdx < lines.length && !anyTableRe.test(lines[endIdx])) {
    endIdx++;
  }

  const remaining = [...lines.slice(0, startIdx), ...lines.slice(endIdx)];
  const cleaned = remaining.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { content: cleaned ? cleaned + "\n" : "", removed: true };
}

export function installForClient(
  clientId: ManagedClientId,
  opts: InstallClientOptions = {}
): InstallActionResult {
  const def = CLIENT_DEFINITIONS.find((d) => d.id === clientId);
  if (!def) {
    throw new Error(`Unknown client id: ${clientId}`);
  }
  const configPath = opts.overridePath ?? def.resolvePaths(process.env, os.homedir(), process.platform).configPath;
  const args = buildServerArgs(opts);

  try {
    const exists = pathExists(configPath);
    const existingContent = exists ? fs.readFileSync(configPath, "utf8") : null;
    const { content, existed } =
      def.format === "json"
        ? mergeJsonMcpConfig(existingContent, def.serverKey, args)
        : mergeTomlMcpConfig(existingContent, def.serverKey, args);

    if (opts.dryRun) {
      return {
        clientId,
        name: def.name,
        configPath,
        action: existed ? "updated" : "installed",
        message: `[dry-run] Would ${existed ? "update" : "write"} ${configPath}`,
      };
    }

    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const backupPath = createBackup(configPath);
    fs.writeFileSync(configPath, content, "utf8");

    return {
      clientId,
      name: def.name,
      configPath,
      action: existed ? "updated" : "installed",
      backupPath,
      message: existed
        ? `Updated local-browser-mcp in ${configPath}`
        : `Installed local-browser-mcp into ${configPath}`,
    };
  } catch (err) {
    return {
      clientId,
      name: def.name,
      configPath,
      action: "error",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export function uninstallForClient(
  clientId: ManagedClientId,
  opts: { dryRun?: boolean; overridePath?: string } = {}
): InstallActionResult {
  const def = CLIENT_DEFINITIONS.find((d) => d.id === clientId);
  if (!def) {
    throw new Error(`Unknown client id: ${clientId}`);
  }
  const configPath = opts.overridePath ?? def.resolvePaths(process.env, os.homedir(), process.platform).configPath;

  if (!pathExists(configPath)) {
    return {
      clientId,
      name: def.name,
      configPath,
      action: "unchanged",
      message: `Config file does not exist: ${configPath}`,
    };
  }

  try {
    const existingContent = fs.readFileSync(configPath, "utf8");
    const { content, removed } =
      def.format === "json"
        ? removeJsonMcpConfig(existingContent, def.serverKey)
        : removeTomlMcpConfig(existingContent, def.serverKey);

    if (!removed) {
      return {
        clientId,
        name: def.name,
        configPath,
        action: "unchanged",
        message: `local-browser-mcp was not configured in ${configPath}`,
      };
    }

    if (opts.dryRun) {
      return {
        clientId,
        name: def.name,
        configPath,
        action: "uninstalled",
        message: `[dry-run] Would remove local-browser-mcp from ${configPath}`,
      };
    }

    const backupPath = createBackup(configPath);
    fs.writeFileSync(configPath, content, "utf8");
    return {
      clientId,
      name: def.name,
      configPath,
      action: "uninstalled",
      backupPath,
      message: `Removed local-browser-mcp from ${configPath}`,
    };
  } catch (err) {
    return {
      clientId,
      name: def.name,
      configPath,
      action: "error",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

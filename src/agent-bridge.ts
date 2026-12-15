import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PACKAGE_VERSION } from "./mcp-server.js";

export type LocalAgentKind = "codex" | "claude" | "dsh" | "agy" | "gemini" | "opencode" | "shell";

export interface DetectedCliTool {
  name: string;
  available: boolean;
  path?: string;
}

export interface AgentBridgeConfig {
  /** Allowed workspace root directory; all file & command ops are confined inside this directory */
  workspaceRoot: string;
  /** Default command timeout for synchronous local_run_command (default: 30000ms) */
  commandTimeoutMs?: number;
  /** Max wall-clock runtime for background agent_dispatch_task (default: 600000ms) */
  maxTaskRuntimeMs?: number;
  /** Allow reading/writing sensitive files like .env / *.key (default: false) */
  allowSensitiveFiles?: boolean;
}

export interface AgentTaskSummary {
  taskId: string;
  agent: LocalAgentKind;
  prompt: string;
  workdir: string;
  status: "running" | "completed" | "failed" | "stopped" | "timed_out";
  startedAt: string;
  finishedAt?: string;
  elapsedMs: number;
  exitCode: number | null;
  logChars: number;
  tailOutput: string;
}

interface InternalTaskRecord {
  taskId: string;
  agent: LocalAgentKind;
  prompt: string;
  workdir: string;
  status: AgentTaskSummary["status"];
  startedAtMs: number;
  finishedAtMs?: number;
  exitCode: number | null;
  logs: string;
  child?: ChildProcess;
  timer?: NodeJS.Timeout;
}

const MAX_LOG_CHARS = 256 * 1024;

const SENSITIVE_FILE_PATTERNS: RegExp[] = [
  /^\.env(?:\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /^id_(?:rsa|ed25519|ecdsa)$/i,
  /credentials\.json$/i,
  /^\.npmrc$/i,
  /^\.pypirc$/i,
  /^gateway-secret\.json$/i,
  /^oauth-state\.json$/i,
];

const SENSITIVE_REL_PATH_PATTERNS: RegExp[] = [
  /(?:^|\/)\.git\/hooks(?:\/|$)/i,
  /(?:^|\/)\.git\/config$/i,
];

const DEFAULT_IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  ".npm-cache",
  "dist",
  "dist-test",
  "target",
  "build_target",
  "__pycache__",
  ".venv",
  "venv",
  ".next",
  "out",
  "coverage",
]);

const DEFAULT_IGNORE_EXTS = new Set([
  ".rwf",
  ".chk",
  ".d2e",
  ".int",
  ".scr",
  ".cub",
  ".cube",
  ".trr",
  ".xtc",
  ".edr",
  ".tng",
]);

const AGENT_BRIDGE_INSTRUCTIONS = [
  "local-agent-bridge exposes a sandboxed local workspace executor and asynchronous local CLI Agent dispatcher (codex, claude, dsh, agy, gemini, opencode, shell) on the user's machine.",
  "Control-plane guidelines:",
  "1. Prefer direct zero-LLM-cost deterministic tools (local_list_files, local_search_text, local_git_inspect, local_read_file, local_edit_file, local_write_file, local_run_command) for file inspection, surgical edits, git review, and running tests—this spends 0 local LLM tokens.",
  "2. Prefer local_edit_file over local_write_file for targeted patches to existing files, and prefer read-only local_search_text / local_git_inspect over local_run_command for code search and git status/diff.",
  "3. Use agent_dispatch_task ONLY for heavy multi-step coding/refactoring jobs where delegating to a local CLI agent (codex/claude/dsh/agy/gemini/opencode) adds real value. It returns immediately with a task_id; poll with agent_task_status and read details with agent_read_logs.",
  "4. All file and command paths are strictly confined to the configured workspace root.",
].join("\n");

const READ_ONLY_LOCAL = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const WRITE_DESTRUCTIVE_LOCAL = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

function okJson(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

export function isSensitiveFilename(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  if (SENSITIVE_REL_PATH_PATTERNS.some((re) => re.test(normalized))) {
    return true;
  }
  const base = path.basename(filePath);
  if (base.toLowerCase() === ".env.example") return false;
  return SENSITIVE_FILE_PATTERNS.some((re) => re.test(base));
}

function isWindowsAppStub(exePath: string): boolean {
  return process.platform === "win32" && /\\microsoft\\windowsapps\\/i.test(exePath);
}

function killTaskTree(child: ChildProcess | undefined): void {
  if (!child) return;
  const pid = child.pid;
  try {
    child.kill("SIGTERM");
  } catch {
    // ignore
  }
  if (process.platform === "win32" && pid && pid > 0) {
    try {
      const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.unref();
    } catch {
      // ignore
    }
  }
}

function loadSimpleGitignoreMatcher(workspaceRoot: string): (relPosix: string, isDir: boolean) => boolean {
  const giPath = path.join(workspaceRoot, ".gitignore");
  if (!fs.existsSync(giPath)) return () => false;
  let lines: string[] = [];
  try {
    lines = fs
      .readFileSync(giPath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && !l.startsWith("!"));
  } catch {
    return () => false;
  }
  const rules: Array<{ dirOnly: boolean; anchored: boolean; re: RegExp }> = [];
  for (const raw of lines.slice(0, 200)) {
    const dirOnly = raw.endsWith("/");
    const anchored = raw.startsWith("/");
    const clean = raw.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!clean) continue;
    const escaped = clean
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "___GLOBSTAR___")
      .replace(/\*/g, "[^/]*")
      .replace(/___GLOBSTAR___/g, ".*")
      .replace(/\?/g, "[^/]");
    const re = anchored ? new RegExp(`^${escaped}(?:$|/)`) : new RegExp(`(?:^|/)${escaped}(?:$|/)`);
    rules.push({ dirOnly, anchored, re });
  }
  return (relPosix: string, isDir: boolean) => {
    for (const r of rules) {
      if (r.dirOnly && !isDir) continue;
      if (r.re.test(relPosix)) return true;
    }
    return false;
  };
}

/**
 * Strictly resolves `targetPath` inside `workspaceRoot`, rejecting `..` traversal
 * and symlink escapes outside the workspace.
 */
export function resolveConfinedPath(
  workspaceRoot: string,
  targetPath: string = ".",
  opts: { allowSensitiveFiles?: boolean } = {}
): string {
  const rootResolved = path.resolve(workspaceRoot);
  const rootReal = fs.existsSync(rootResolved) ? fs.realpathSync(rootResolved) : rootResolved;

  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(rootReal, targetPath);

  const rel = path.relative(rootReal, candidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(
      `Path "${targetPath}" escapes the allowed workspace root (${rootReal}). Access denied.`
    );
  }

  // Symlink escape check on existing path or nearest existing ancestor
  let checkPath = candidate;
  while (!fs.existsSync(checkPath)) {
    const parent = path.dirname(checkPath);
    if (parent === checkPath) break;
    checkPath = parent;
  }
  if (fs.existsSync(checkPath)) {
    const realAncestor = fs.realpathSync(checkPath);
    const ancRel = path.relative(rootReal, realAncestor);
    if (ancRel.startsWith("..") || path.isAbsolute(ancRel)) {
      throw new Error(
        `Path "${targetPath}" resolves via symlink outside workspace root (${rootReal}). Access denied.`
      );
    }
  }

  if (!opts.allowSensitiveFiles && isSensitiveFilename(candidate)) {
    throw new Error(
      `Access denied to sensitive file "${path.basename(candidate)}" under least-privilege workspace policy.`
    );
  }

  return candidate;
}

export function detectLocalCliTools(): DetectedCliTool[] {
  const names = [
    "codex",
    "claude",
    "dsh",
    "agy",
    "gemini",
    "opencode",
    "cli-hub",
    "douyin-open-cli",
    "omni-desktop",
    "cloudflared",
    "tailscale",
    "git",
    "node",
    "python",
    "python3",
  ];
  const finder = process.platform === "win32" ? "where" : "which";
  return names.map((name) => {
    try {
      const res = spawnSync(finder, [name], {
        encoding: "utf8",
        timeout: 3000,
        windowsHide: true,
      });
      if (res.status === 0 && res.stdout.trim()) {
        const lines = res.stdout
          .trim()
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const realPath = lines.find((l) => !isWindowsAppStub(l));
        if (realPath) {
          return { name, available: true, path: realPath };
        }
      }
    } catch {
      // ignore probe errors
    }
    return { name, available: false };
  });
}

export interface AgentCommandSpec {
  bin: string;
  args: string[];
  stdinPrompt?: string;
  useShell?: boolean;
}

/**
 * Escapes an argument for Windows cmd.exe when spawning .cmd shims with shell: true.
 */
export function escapeWindowsCmdArg(arg: string): string {
  if (arg.length === 0) return '""';
  if (/^[A-Za-z0-9_./:=+-]+$/.test(arg)) return arg;
  const sanitized = arg.replace(/\r?\n/g, " ");
  const escaped = sanitized
    .replace(/(\\*)\"/g, '$1$1\\"')
    .replace(/(\\+)$/, "$1$1")
    .replace(/%/g, "%%");
  return `"${escaped}"`;
}

export function buildAgentCommandSpec(agent: LocalAgentKind, prompt: string): AgentCommandSpec {
  if (agent === "codex") {
    return {
      bin: "codex",
      args: ["exec", "--approve-for-me", "--skip-git-repo-check", "-"],
      stdinPrompt: prompt,
    };
  }
  if (agent === "claude") {
    return {
      bin: "claude",
      args: ["-p"],
      stdinPrompt: prompt,
    };
  }
  if (agent === "dsh") {
    return {
      bin: "dsh",
      args: ["--profile", "headless", "--permission-mode", "workspace-write", "--approval-policy", "never", "-"],
      stdinPrompt: prompt,
    };
  }
  if (agent === "agy") {
    return {
      bin: "agy",
      args: ["--mode", "auto", "--print", prompt],
    };
  }
  if (agent === "gemini") {
    return { bin: "gemini", args: ["-p", prompt] };
  }
  if (agent === "opencode") {
    return { bin: "opencode", args: ["run", prompt] };
  }
  return {
    bin: prompt,
    args: [],
    useShell: true,
  };
}

function appendBoundedLog(current: string, chunk: string): string {
  const combined = current + chunk;
  if (combined.length <= MAX_LOG_CHARS) return combined;
  return "[...older output truncated...]\n" + combined.slice(combined.length - MAX_LOG_CHARS);
}

export class LocalAgentBridgeManager {
  public readonly workspaceRoot: string;
  private readonly commandTimeoutMs: number;
  private readonly maxTaskRuntimeMs: number;
  private readonly allowSensitiveFiles: boolean;
  private readonly tasks = new Map<string, InternalTaskRecord>();

  constructor(config: AgentBridgeConfig) {
    const resolved = path.resolve(config.workspaceRoot);
    this.workspaceRoot = fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
    this.commandTimeoutMs = config.commandTimeoutMs ?? 30000;
    this.maxTaskRuntimeMs = config.maxTaskRuntimeMs ?? 600000;
    this.allowSensitiveFiles = Boolean(config.allowSensitiveFiles ?? false);
  }

  getWorkspaceInfo(): {
    workspaceRoot: string;
    platform: NodeJS.Platform;
    gitBranch: string | null;
    gitDirtyFiles: number | null;
    detectedTools: DetectedCliTool[];
    activeTasks: number;
  } {
    let gitBranch: string | null = null;
    let gitDirtyFiles: number | null = null;
    try {
      const br = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
        cwd: this.workspaceRoot,
        encoding: "utf8",
        timeout: 3000,
        windowsHide: true,
      });
      if (br.status === 0) gitBranch = br.stdout.trim();
      const st = spawnSync("git", ["status", "--porcelain"], {
        cwd: this.workspaceRoot,
        encoding: "utf8",
        timeout: 3000,
        windowsHide: true,
      });
      if (st.status === 0) {
        gitDirtyFiles = st.stdout.trim() ? st.stdout.trim().split(/\r?\n/).length : 0;
      }
    } catch {
      // not a git repo or git unavailable
    }

    let activeTasks = 0;
    for (const t of this.tasks.values()) {
      if (t.status === "running") activeTasks += 1;
    }

    return {
      workspaceRoot: this.workspaceRoot,
      platform: process.platform,
      gitBranch,
      gitDirtyFiles,
      detectedTools: detectLocalCliTools(),
      activeTasks,
    };
  }

  listFiles(opts: { subpath?: string; maxDepth?: number; maxEntries?: number; includeIgnored?: boolean } = {}): {
    root: string;
    entries: Array<{ path: string; type: "file" | "dir"; sizeBytes?: number }>;
    truncated: boolean;
  } {
    const startDir = resolveConfinedPath(this.workspaceRoot, opts.subpath ?? ".", {
      allowSensitiveFiles: true,
    });
    if (!fs.existsSync(startDir) || !fs.statSync(startDir).isDirectory()) {
      throw new Error(`Directory does not exist: ${opts.subpath ?? "."}`);
    }

    const maxDepth = Math.min(Math.max(opts.maxDepth ?? 3, 1), 6);
    const maxEntries = Math.min(Math.max(opts.maxEntries ?? 200, 1), 1000);
    const includeIgnored = Boolean(opts.includeIgnored);
    const isGitIgnored = includeIgnored ? () => false : loadSimpleGitignoreMatcher(this.workspaceRoot);
    const entries: Array<{ path: string; type: "file" | "dir"; sizeBytes?: number }> = [];
    let truncated = false;

    const walk = (dir: string, depth: number) => {
      if (entries.length >= maxEntries) {
        truncated = true;
        return;
      }
      let items: fs.Dirent[];
      try {
        items = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const item of items) {
        if (entries.length >= maxEntries) {
          truncated = true;
          return;
        }
        if (item.isDirectory() && item.name === ".git") continue;
        if (!includeIgnored && item.isDirectory() && DEFAULT_IGNORE_DIRS.has(item.name)) continue;
        const full = path.join(dir, item.name);
        if (!this.allowSensitiveFiles && isSensitiveFilename(full)) continue;
        const rel = path.relative(this.workspaceRoot, full).replace(/\\/g, "/");
        if (!includeIgnored && isGitIgnored(rel, item.isDirectory())) continue;
        if (item.isDirectory()) {
          entries.push({ path: rel, type: "dir" });
          if (depth < maxDepth) walk(full, depth + 1);
        } else if (item.isFile()) {
          const ext = path.extname(item.name).toLowerCase();
          if (!includeIgnored && DEFAULT_IGNORE_EXTS.has(ext)) continue;
          let sizeBytes: number | undefined;
          try {
            sizeBytes = fs.statSync(full).size;
          } catch {
            // ignore
          }
          entries.push({ path: rel, type: "file", sizeBytes });
        }
      }
    };

    walk(startDir, 1);
    return {
      root: path.relative(this.workspaceRoot, startDir).replace(/\\/g, "/") || ".",
      entries,
      truncated,
    };
  }

  readFile(opts: { filePath: string; offsetLine?: number; limitLines?: number }): {
    path: string;
    totalLines: number;
    offsetLine: number;
    returnedLines: number;
    truncated: boolean;
    content: string;
  } {
    const resolved = resolveConfinedPath(this.workspaceRoot, opts.filePath, {
      allowSensitiveFiles: this.allowSensitiveFiles,
    });
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`File not found: ${opts.filePath}`);
    }
    const stat = fs.statSync(resolved);
    if (stat.size > 2 * 1024 * 1024) {
      throw new Error(`File "${opts.filePath}" exceeds 2 MB safety limit (${stat.size} bytes).`);
    }
    const allLines = fs.readFileSync(resolved, "utf8").split(/\r?\n/);
    const offset = Math.max(1, opts.offsetLine ?? 1);
    const limit = Math.min(Math.max(1, opts.limitLines ?? 200), 1000);
    const slice = allLines.slice(offset - 1, offset - 1 + limit);
    const numbered = slice.map((line, i) => `${offset + i}: ${line}`).join("\n");

    return {
      path: path.relative(this.workspaceRoot, resolved).replace(/\\/g, "/"),
      totalLines: allLines.length,
      offsetLine: offset,
      returnedLines: slice.length,
      truncated: offset - 1 + limit < allLines.length,
      content: numbered,
    };
  }

  writeFile(opts: { filePath: string; content: string }): {
    path: string;
    bytesWritten: number;
  } {
    const resolved = resolveConfinedPath(this.workspaceRoot, opts.filePath, {
      allowSensitiveFiles: this.allowSensitiveFiles,
    });
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, opts.content, "utf8");
    return {
      path: path.relative(this.workspaceRoot, resolved).replace(/\\/g, "/"),
      bytesWritten: Buffer.byteLength(opts.content, "utf8"),
    };
  }

  editFile(opts: {
    filePath: string;
    oldText: string;
    newText: string;
    replaceAll?: boolean;
  }): {
    path: string;
    replacements: number;
    bytesWritten: number;
    diffPreview: string;
  } {
    if (!opts.oldText) {
      throw new Error("old_text must be a non-empty string.");
    }
    const resolved = resolveConfinedPath(this.workspaceRoot, opts.filePath, {
      allowSensitiveFiles: this.allowSensitiveFiles,
    });
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`File not found: ${opts.filePath}`);
    }
    const stat = fs.statSync(resolved);
    if (stat.size > 2 * 1024 * 1024) {
      throw new Error(`File "${opts.filePath}" exceeds 2 MB safety limit.`);
    }
    const original = fs.readFileSync(resolved, "utf8");
    const parts = original.split(opts.oldText);
    const matchCount = parts.length - 1;
    if (matchCount === 0) {
      throw new Error(`old_text not found in "${opts.filePath}". Read the file first to confirm exact whitespace.`);
    }
    if (matchCount > 1 && !opts.replaceAll) {
      throw new Error(
        `old_text matched ${matchCount} occurrences in "${opts.filePath}". Provide more surrounding context or pass replace_all: true.`
      );
    }

    const updated = opts.replaceAll
      ? parts.join(opts.newText)
      : original.slice(0, original.indexOf(opts.oldText)) +
        opts.newText +
        original.slice(original.indexOf(opts.oldText) + opts.oldText.length);
    const replacements = opts.replaceAll ? matchCount : 1;

    fs.writeFileSync(resolved, updated, "utf8");
    const relPath = path.relative(this.workspaceRoot, resolved).replace(/\\/g, "/");
    const removedLines = opts.oldText.split(/\r?\n/).map((l) => `- ${l}`);
    const addedLines = opts.newText.split(/\r?\n/).map((l) => `+ ${l}`);
    const diffPreview = [
      `--- a/${relPath}`,
      `+++ b/${relPath}`,
      `@@ ${replacements} replacement(s) @@`,
      ...removedLines.slice(0, 25),
      ...addedLines.slice(0, 25),
    ].join("\n");

    return {
      path: relPath,
      replacements,
      bytesWritten: Buffer.byteLength(updated, "utf8"),
      diffPreview,
    };
  }

  searchText(opts: {
    query: string;
    subpath?: string;
    glob?: string;
    regex?: boolean;
    caseSensitive?: boolean;
    maxMatches?: number;
  }): {
    root: string;
    query: string;
    engine: "ripgrep" | "node";
    matches: Array<{ path: string; line: number; text: string }>;
    truncated: boolean;
  } {
    const query = (opts.query ?? "").trim();
    if (!query) {
      throw new Error("query must be a non-empty string.");
    }
    const startDir = resolveConfinedPath(this.workspaceRoot, opts.subpath ?? ".", {
      allowSensitiveFiles: true,
    });
    if (!fs.existsSync(startDir)) {
      throw new Error(`Search path does not exist: ${opts.subpath ?? "."}`);
    }
    const maxMatches = Math.min(Math.max(1, opts.maxMatches ?? 50), 200);
    const rootRel = path.relative(this.workspaceRoot, startDir).replace(/\\/g, "/") || ".";

    // Fast path: ripgrep (rg --json) with shell: false
    const rgArgs = ["--json", "--no-heading", "--max-filesize", "1M"];
    if (!opts.regex) rgArgs.push("--fixed-strings");
    if (!opts.caseSensitive) rgArgs.push("--ignore-case");
    if (opts.glob && opts.glob.trim()) {
      rgArgs.push("--glob", opts.glob.trim());
    }
    for (const d of DEFAULT_IGNORE_DIRS) {
      rgArgs.push("--glob", `!${d}/**`);
    }
    rgArgs.push("--", query, startDir);

    try {
      const rg = spawnSync("rg", rgArgs, {
        encoding: "utf8",
        timeout: 8000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        shell: false,
      });
      if (rg.error == null && (rg.status === 0 || rg.status === 1)) {
        const matches: Array<{ path: string; line: number; text: string }> = [];
        let truncated = false;
        for (const line of (rg.stdout || "").split(/\r?\n/)) {
          if (!line.trim()) continue;
          try {
            const ev = JSON.parse(line) as {
              type?: string;
              data?: { path?: { text?: string }; line_number?: number; lines?: { text?: string } };
            };
            if (ev.type !== "match" || !ev.data?.path?.text) continue;
            const fullPath = path.resolve(ev.data.path.text);
            if (!this.allowSensitiveFiles && isSensitiveFilename(fullPath)) continue;
            if (matches.length >= maxMatches) {
              truncated = true;
              break;
            }
            matches.push({
              path: path.relative(this.workspaceRoot, fullPath).replace(/\\/g, "/"),
              line: ev.data.line_number ?? 1,
              text: (ev.data.lines?.text ?? "").replace(/\r?\n$/, "").slice(0, 300),
            });
          } catch {
            // ignore malformed JSONL line
          }
        }
        return { root: rootRel, query, engine: "ripgrep", matches, truncated };
      }
    } catch {
      // fall through to pure-Node search
    }

    // Pure-Node fallback
    const matcher = opts.regex
      ? new RegExp(query, opts.caseSensitive ? "" : "i")
      : null;
    const needleLower = opts.caseSensitive ? query : query.toLowerCase();
    const globRe = opts.glob?.trim()
      ? new RegExp(
          "^" +
            opts.glob
              .trim()
              .replace(/[.+^${}()|[\]\\]/g, "\\$&")
              .replace(/\*\*/g, ".*")
              .replace(/\*/g, "[^/]*") +
            "$",
          "i"
        )
      : null;
    const isGitIgnored = loadSimpleGitignoreMatcher(this.workspaceRoot);
    const matches: Array<{ path: string; line: number; text: string }> = [];
    let truncated = false;

    const scanFile = (full: string) => {
      if (truncated) return;
      if (!this.allowSensitiveFiles && isSensitiveFilename(full)) return;
      const ext = path.extname(full).toLowerCase();
      if (DEFAULT_IGNORE_EXTS.has(ext)) return;
      const rel = path.relative(this.workspaceRoot, full).replace(/\\/g, "/");
      if (globRe && !globRe.test(path.basename(full)) && !globRe.test(rel)) return;
      let st: fs.Stats;
      try {
        st = fs.statSync(full);
      } catch {
        return;
      }
      if (!st.isFile() || st.size > 1024 * 1024) return;
      let buf: Buffer;
      try {
        buf = fs.readFileSync(full);
      } catch {
        return;
      }
      // Skip binary files containing NUL byte in first 4KB
      if (buf.subarray(0, 4096).includes(0)) return;
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i];
        const hit = matcher
          ? matcher.test(lineText)
          : (opts.caseSensitive ? lineText : lineText.toLowerCase()).includes(needleLower);
        if (hit) {
          if (matches.length >= maxMatches) {
            truncated = true;
            return;
          }
          matches.push({ path: rel, line: i + 1, text: lineText.slice(0, 300) });
        }
      }
    };

    const walk = (dir: string, depth: number) => {
      if (truncated || depth > 8) return;
      let items: fs.Dirent[];
      try {
        items = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const item of items) {
        if (truncated) return;
        const full = path.join(dir, item.name);
        const rel = path.relative(this.workspaceRoot, full).replace(/\\/g, "/");
        if (item.isDirectory()) {
          if (DEFAULT_IGNORE_DIRS.has(item.name) || isGitIgnored(rel, true)) continue;
          walk(full, depth + 1);
        } else if (item.isFile()) {
          if (isGitIgnored(rel, false)) continue;
          scanFile(full);
        }
      }
    };

    if (fs.statSync(startDir).isFile()) {
      scanFile(startDir);
    } else {
      walk(startDir, 0);
    }

    return { root: rootRel, query, engine: "node", matches, truncated };
  }

  gitInspect(opts: {
    action: "status" | "diff" | "diff_stat" | "log" | "branch";
    subpath?: string;
    file?: string;
    limit?: number;
  }): {
    action: string;
    workdir: string;
    exitCode: number | null;
    output: string;
    truncated: boolean;
  } {
    const cwd = resolveConfinedPath(this.workspaceRoot, opts.subpath ?? ".", {
      allowSensitiveFiles: true,
    });
    const limit = Math.min(Math.max(1, opts.limit ?? 15), 50);
    let args: string[];
    switch (opts.action) {
      case "status":
        args = ["status", "-sb"];
        break;
      case "diff_stat":
        args = ["diff", "--stat"];
        break;
      case "diff":
        args = ["diff"];
        break;
      case "log":
        args = ["log", `-n`, String(limit), "--oneline", "--decorate"];
        break;
      case "branch":
        args = ["branch", "-vv"];
        break;
      default:
        throw new Error(`Unsupported git inspect action: ${String(opts.action)}`);
    }

    if ((opts.action === "diff" || opts.action === "diff_stat") && opts.file && opts.file.trim()) {
      const target = resolveConfinedPath(this.workspaceRoot, opts.file.trim(), {
        allowSensitiveFiles: this.allowSensitiveFiles,
      });
      const rel = path.relative(cwd, target).replace(/\\/g, "/");
      args.push("--", rel);
    }

    const res = spawnSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 8000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      shell: false,
    });

    const combined = (res.stdout || "") + (res.stderr ? `\n${res.stderr}` : "");
    const MAX_OUT = 32 * 1024;
    const truncated = combined.length > MAX_OUT;
    return {
      action: opts.action,
      workdir: path.relative(this.workspaceRoot, cwd).replace(/\\/g, "/") || ".",
      exitCode: res.status,
      output: truncated ? combined.slice(0, MAX_OUT) + "\n[...output truncated...]" : combined,
      truncated,
    };
  }

  async runCommand(opts: {
    command: string;
    subpath?: string;
    timeoutMs?: number;
  }): Promise<{
    command: string;
    workdir: string;
    exitCode: number | null;
    timedOut: boolean;
    elapsedMs: number;
    stdout: string;
    stderr: string;
  }> {
    const cwd = resolveConfinedPath(this.workspaceRoot, opts.subpath ?? ".", {
      allowSensitiveFiles: true,
    });
    const timeoutMs = Math.min(Math.max(1000, opts.timeoutMs ?? this.commandTimeoutMs), 120000);
    const start = Date.now();
    const MAX_OUT = 32 * 1024;

    return new Promise((resolve, reject) => {
      const child = spawn(opts.command, {
        cwd,
        shell: true,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
      }, timeoutMs);

      child.stdout?.on("data", (d: Buffer) => {
        if (stdout.length < MAX_OUT) {
          stdout += d.toString("utf8").slice(0, MAX_OUT - stdout.length);
        }
      });
      child.stderr?.on("data", (d: Buffer) => {
        if (stderr.length < MAX_OUT) {
          stderr += d.toString("utf8").slice(0, MAX_OUT - stderr.length);
        }
      });

      child.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.once("close", (code) => {
        clearTimeout(timer);
        resolve({
          command: opts.command,
          workdir: path.relative(this.workspaceRoot, cwd).replace(/\\/g, "/") || ".",
          exitCode: code,
          timedOut,
          elapsedMs: Date.now() - start,
          stdout,
          stderr,
        });
      });
    });
  }

  dispatchTask(opts: {
    agent: LocalAgentKind;
    prompt: string;
    subpath?: string;
    timeoutMs?: number;
  }): AgentTaskSummary {
    const cwd = resolveConfinedPath(this.workspaceRoot, opts.subpath ?? ".", {
      allowSensitiveFiles: true,
    });
    const taskId = `task_${crypto.randomBytes(6).toString("hex")}`;
    const timeoutMs = Math.min(
      Math.max(5000, opts.timeoutMs ?? this.maxTaskRuntimeMs),
      30 * 60 * 1000
    );

    let child: ChildProcess;
    const spec = buildAgentCommandSpec(opts.agent, opts.prompt);
    if (spec.useShell) {
      child = spawn(opts.prompt, {
        cwd,
        shell: true,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } else {
      const isWin = process.platform === "win32";
      const spawnArgs = isWin ? spec.args.map(escapeWindowsCmdArg) : spec.args;
      child = spawn(spec.bin, spawnArgs, {
        cwd,
        shell: isWin,
        windowsHide: true,
        stdio: [spec.stdinPrompt !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
      });
      if (spec.stdinPrompt !== undefined && child.stdin) {
        child.stdin.on("error", () => {
          // ignore EPIPE if child exits before consuming stdin
        });
        child.stdin.end(spec.stdinPrompt, "utf8");
      }
    }

    const record: InternalTaskRecord = {
      taskId,
      agent: opts.agent,
      prompt: opts.prompt,
      workdir: path.relative(this.workspaceRoot, cwd).replace(/\\/g, "/") || ".",
      status: "running",
      startedAtMs: Date.now(),
      exitCode: null,
      logs: "",
      child,
    };

    record.timer = setTimeout(() => {
      if (record.status === "running") {
        record.status = "timed_out";
        record.finishedAtMs = Date.now();
        record.logs = appendBoundedLog(record.logs, `\n[agent-bridge] Task timed out after ${timeoutMs}ms\n`);
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
      }
    }, timeoutMs);

    child.stdout?.on("data", (d: Buffer) => {
      record.logs = appendBoundedLog(record.logs, d.toString("utf8"));
    });
    child.stderr?.on("data", (d: Buffer) => {
      record.logs = appendBoundedLog(record.logs, d.toString("utf8"));
    });
    child.once("error", (err) => {
      if (record.timer) clearTimeout(record.timer);
      record.status = "failed";
      record.finishedAtMs = Date.now();
      record.logs = appendBoundedLog(record.logs, `\n[agent-bridge] Spawn error: ${err.message}\n`);
    });
    child.once("close", (code) => {
      if (record.timer) clearTimeout(record.timer);
      record.exitCode = code;
      record.finishedAtMs = record.finishedAtMs ?? Date.now();
      if (record.status === "running") {
        record.status = code === 0 ? "completed" : "failed";
      }
      record.child = undefined;
    });

    this.tasks.set(taskId, record);
    return this.toSummary(record);
  }

  listTasks(): AgentTaskSummary[] {
    return [...this.tasks.values()]
      .sort((a, b) => b.startedAtMs - a.startedAtMs)
      .slice(0, 50)
      .map((r) => this.toSummary(r));
  }

  getTaskStatus(taskId: string): AgentTaskSummary {
    const rec = this.tasks.get(taskId);
    if (!rec) {
      throw new Error(`Unknown task_id "${taskId}". Call agent_list_tasks to see active/recent tasks.`);
    }
    return this.toSummary(rec);
  }

  readTaskLogs(opts: { taskId: string; offset?: number; limit?: number }): {
    taskId: string;
    status: AgentTaskSummary["status"];
    totalChars: number;
    offset: number;
    chunk: string;
    hasMore: boolean;
  } {
    const rec = this.tasks.get(opts.taskId);
    if (!rec) {
      throw new Error(`Unknown task_id "${opts.taskId}".`);
    }
    const offset = Math.max(0, opts.offset ?? 0);
    const limit = Math.min(Math.max(100, opts.limit ?? 8000), 32000);
    const chunk = rec.logs.slice(offset, offset + limit);
    return {
      taskId: rec.taskId,
      status: rec.status,
      totalChars: rec.logs.length,
      offset,
      chunk,
      hasMore: offset + limit < rec.logs.length,
    };
  }

  stopTask(taskId: string): AgentTaskSummary {
    const rec = this.tasks.get(taskId);
    if (!rec) {
      throw new Error(`Unknown task_id "${taskId}".`);
    }
    if (rec.status === "running" && rec.child) {
      rec.status = "stopped";
      rec.finishedAtMs = Date.now();
      if (rec.timer) clearTimeout(rec.timer);
      try {
        killTaskTree(rec.child);
      } catch {
        // ignore
      }
      rec.logs = appendBoundedLog(rec.logs, "\n[agent-bridge] Task stopped by user request.\n");
    }
    return this.toSummary(rec);
  }

  dispose(): void {
    for (const rec of this.tasks.values()) {
      if (rec.timer) clearTimeout(rec.timer);
      if (rec.child && rec.status === "running") {
        try {
          killTaskTree(rec.child);
        } catch {
          // ignore
        }
      }
    }
  }

  private toSummary(rec: InternalTaskRecord): AgentTaskSummary {
    const endMs = rec.finishedAtMs ?? Date.now();
    return {
      taskId: rec.taskId,
      agent: rec.agent,
      prompt: rec.prompt.slice(0, 200),
      workdir: rec.workdir,
      status: rec.status,
      startedAt: new Date(rec.startedAtMs).toISOString(),
      ...(rec.finishedAtMs ? { finishedAt: new Date(rec.finishedAtMs).toISOString() } : {}),
      elapsedMs: endMs - rec.startedAtMs,
      exitCode: rec.exitCode,
      logChars: rec.logs.length,
      tailOutput: rec.logs.slice(-1500),
    };
  }
}

export function createAgentBridgeMcpServer(bridge: LocalAgentBridgeManager): McpServer {
  const server = new McpServer(
    {
      name: "local-agent-bridge",
      version: PACKAGE_VERSION,
    },
    {
      instructions: AGENT_BRIDGE_INSTRUCTIONS,
    }
  );

  server.registerTool(
    "local_workspace_info",
    {
      title: "Workspace & Local Agents Info",
      description:
        "Inspect the sandboxed workspace root, git branch/dirty count, available local CLI agents (codex, claude, dsh, python, node), and active background task count.",
      inputSchema: {},
      annotations: READ_ONLY_LOCAL,
    },
    async () => {
      try {
        return okJson(bridge.getWorkspaceInfo());
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "local_list_files",
    {
      title: "List Workspace Files",
      description:
        "List files and directories inside the sandboxed workspace root (zero local LLM cost; skips build artifacts, .gitignore matches, and huge QC scratch files by default).",
      inputSchema: {
        subpath: z.string().optional().describe("Relative directory path inside workspace (default: '.')."),
        max_depth: z.number().int().min(1).max(6).optional().describe("Maximum directory depth (default: 3)."),
        max_entries: z.number().int().min(1).max(1000).optional().describe("Maximum entries returned (default: 200)."),
        include_ignored: z.boolean().optional().describe("Include ignored build/scratch directories and files (default: false)."),
      },
      annotations: READ_ONLY_LOCAL,
    },
    async (args) => {
      try {
        return okJson(
          bridge.listFiles({
            subpath: args.subpath,
            maxDepth: args.max_depth,
            maxEntries: args.max_entries,
            includeIgnored: args.include_ignored,
          })
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "local_search_text",
    {
      title: "Search Workspace Text",
      description:
        "Read-only full-text or regex search inside the sandboxed workspace (uses ripgrep when available, with pure-Node fallback; zero local LLM cost).",
      inputSchema: {
        query: z.string().describe("Text or regex pattern to search for."),
        subpath: z.string().optional().describe("Optional relative subdirectory or file inside workspace."),
        glob: z.string().optional().describe("Optional filename glob filter (e.g. '*.ts', '*.py')."),
        regex: z.boolean().optional().describe("Interpret query as regex (default: false, literal substring)."),
        case_sensitive: z.boolean().optional().describe("Case-sensitive matching (default: false)."),
        max_matches: z.number().int().min(1).max(200).optional().describe("Max matches to return (default: 50)."),
      },
      annotations: READ_ONLY_LOCAL,
    },
    async (args) => {
      try {
        return okJson(
          bridge.searchText({
            query: args.query,
            subpath: args.subpath,
            glob: args.glob,
            regex: args.regex,
            caseSensitive: args.case_sensitive,
            maxMatches: args.max_matches,
          })
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "local_git_inspect",
    {
      title: "Inspect Git Status / Diff / Log",
      description:
        "Read-only Git inspection inside the sandboxed workspace (status, diff, diff_stat, log, branch) without triggering write confirmations.",
      inputSchema: {
        action: z
          .enum(["status", "diff", "diff_stat", "log", "branch"])
          .describe("Read-only git subcommand to execute."),
        subpath: z.string().optional().describe("Optional relative subdirectory inside workspace."),
        file: z.string().optional().describe("Optional relative file path for diff / diff_stat."),
        limit: z.number().int().min(1).max(50).optional().describe("Commit count for action='log' (default: 15)."),
      },
      annotations: READ_ONLY_LOCAL,
    },
    async (args) => {
      try {
        return okJson(
          bridge.gitInspect({
            action: args.action,
            subpath: args.subpath,
            file: args.file,
            limit: args.limit,
          })
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "local_read_file",
    {
      title: "Read Workspace File",
      description:
        "Read a UTF-8 text file inside the sandboxed workspace root with line numbers (sensitive credential files like .env / *.key are blocked by default).",
      inputSchema: {
        path: z.string().describe("Relative file path inside workspace."),
        offset_line: z.number().int().min(1).optional().describe("1-based starting line number (default: 1)."),
        limit_lines: z.number().int().min(1).max(1000).optional().describe("Maximum lines to read (default: 200)."),
      },
      annotations: READ_ONLY_LOCAL,
    },
    async (args) => {
      try {
        return okJson(
          bridge.readFile({
            filePath: args.path,
            offsetLine: args.offset_line,
            limitLines: args.limit_lines,
          })
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "local_edit_file",
    {
      title: "Edit Workspace File (Exact Patch)",
      description:
        "[Write] Apply a targeted block replacement to an existing UTF-8 text file inside the sandboxed workspace and return a unified diff preview.",
      inputSchema: {
        path: z.string().describe("Relative file path inside workspace."),
        old_text: z.string().describe("Exact existing text block to replace (must match uniquely unless replace_all is true)."),
        new_text: z.string().describe("Replacement text."),
        replace_all: z.boolean().optional().describe("Replace all occurrences instead of requiring a unique match (default: false)."),
      },
      annotations: WRITE_DESTRUCTIVE_LOCAL,
    },
    async (args) => {
      try {
        return okJson(
          bridge.editFile({
            filePath: args.path,
            oldText: args.old_text,
            newText: args.new_text,
            replaceAll: args.replace_all,
          })
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "local_write_file",
    {
      title: "Write Workspace File",
      description:
        "[Write] Create or update a UTF-8 text file inside the sandboxed workspace root.",
      inputSchema: {
        path: z.string().describe("Relative file path inside workspace."),
        content: z.string().describe("Full UTF-8 text content to write."),
      },
      annotations: WRITE_DESTRUCTIVE_LOCAL,
    },
    async (args) => {
      try {
        return okJson(bridge.writeFile({ filePath: args.path, content: args.content }));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "local_run_command",
    {
      title: "Run Local Command",
      description:
        "[Write] Execute a bounded command inside the sandboxed workspace (e.g. git status, npm test, python scripts) with zero local LLM token cost.",
      inputSchema: {
        command: z.string().describe("Command string to execute inside workspace."),
        subpath: z.string().optional().describe("Optional relative subdirectory inside workspace."),
        timeout_ms: z.number().int().min(1000).max(120000).optional().describe("Timeout in ms (default: 30000)."),
      },
      annotations: WRITE_DESTRUCTIVE_LOCAL,
    },
    async (args) => {
      try {
        return okJson(
          await bridge.runCommand({
            command: args.command,
            subpath: args.subpath,
            timeoutMs: args.timeout_ms,
          })
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "agent_dispatch_task",
    {
      title: "Dispatch Async Local Agent Task",
      description:
        "[Write] Start a heavy multi-step coding or automation task asynchronously using a local CLI agent (codex, claude, dsh, agy, gemini, opencode, or shell) in the background. Returns immediately with task_id to prevent cloud HTTP timeouts.",
      inputSchema: {
        agent: z
          .enum(["codex", "claude", "dsh", "agy", "gemini", "opencode", "shell"])
          .describe("Local runner to dispatch: codex, claude, dsh, agy, gemini, opencode, or shell."),
        prompt: z.string().describe("Task prompt (for agent CLIs) or shell command (for shell)."),
        subpath: z.string().optional().describe("Optional relative working subdirectory inside workspace."),
        timeout_ms: z.number().int().min(5000).max(1800000).optional().describe("Max wall-clock timeout in ms (default: 600000)."),
      },
      annotations: WRITE_DESTRUCTIVE_LOCAL,
    },
    async (args) => {
      try {
        return okJson(
          bridge.dispatchTask({
            agent: args.agent,
            prompt: args.prompt,
            subpath: args.subpath,
            timeoutMs: args.timeout_ms,
          })
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "agent_task_status",
    {
      title: "Check Local Agent Task Status",
      description: "Check status, exit code, elapsed time, and tail output of a dispatched background task.",
      inputSchema: {
        task_id: z.string().describe("Task id returned by agent_dispatch_task."),
      },
      annotations: READ_ONLY_LOCAL,
    },
    async (args) => {
      try {
        return okJson(bridge.getTaskStatus(args.task_id));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "agent_read_logs",
    {
      title: "Read Local Agent Task Logs",
      description: "Read paginated stdout/stderr logs of a dispatched background task.",
      inputSchema: {
        task_id: z.string().describe("Task id returned by agent_dispatch_task."),
        offset: z.number().int().min(0).optional().describe("Character offset (default: 0)."),
        limit: z.number().int().min(100).max(32000).optional().describe("Max characters to return (default: 8000)."),
      },
      annotations: READ_ONLY_LOCAL,
    },
    async (args) => {
      try {
        return okJson(
          bridge.readTaskLogs({
            taskId: args.task_id,
            offset: args.offset,
            limit: args.limit,
          })
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "agent_stop_task",
    {
      title: "Stop Local Agent Task",
      description: "[Write] Terminate a running background local agent task.",
      inputSchema: {
        task_id: z.string().describe("Task id to stop."),
      },
      annotations: WRITE_DESTRUCTIVE_LOCAL,
    },
    async (args) => {
      try {
        return okJson(bridge.stopTask(args.task_id));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "agent_list_tasks",
    {
      title: "List Local Agent Tasks",
      description: "List active and recent background local agent tasks.",
      inputSchema: {},
      annotations: READ_ONLY_LOCAL,
    },
    async () => {
      try {
        return okJson({ tasks: bridge.listTasks() });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

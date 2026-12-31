import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { assertSafeProfileDirectory } from "./browser-launcher.js";
import { LocalBrowserManager } from "./cdp-client.js";
import { PACKAGE_VERSION } from "./mcp-server.js";
import { TaskNotifier } from "./notifier.js";
import { TaskStore, type PersistedTaskRecord, type TaskStatus } from "./task-governor.js";
import type { ToolAnnotationMode, WorkspaceEntry, WorkspacePolicy } from "./types.js";

const WORKSPACE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const POLICY_RANK: Record<WorkspacePolicy, number> = {
  "read-only": 0,
  "code-edit": 1,
  "full-cli": 2,
};

export type LocalAgentKind = "codex" | "claude" | "dsh" | "agy" | "gemini" | "opencode" | "doubao" | "shell";

export interface DetectedCliTool {
  name: string;
  available: boolean;
  path?: string;
}

export interface AgentBridgeConfig {
  /** Allowed workspace root directory; all file & command ops are confined inside this directory */
  workspaceRoot: string;
  /** Optional named multi-workspace registry */
  workspaces?: WorkspaceEntry[];
  /** Optional active workspace id from workspaces[] */
  activeWorkspaceId?: string;
  /** Max concurrent heavy background agent tasks (default: 2) */
  maxConcurrentHeavy?: number;
  /** Tool annotation mode: "strict" (destructiveHint: true on writes) or "trusted" (non-destructive workspace writes to reduce Gemini Web confirmation popups) */
  toolAnnotationMode?: ToolAnnotationMode;
  /** Optional async completion notifier (Webhook + desktop toast) */
  notifier?: TaskNotifier;
  /** Optional path to persist task queue history ("memory" disables disk persistence) */
  tasksStorePath?: string | null;
  /** Default command timeout for synchronous local_run_command (default: 30000ms) */
  commandTimeoutMs?: number;
  /** Max wall-clock runtime for background agent_dispatch_task (default: 600000ms) */
  maxTaskRuntimeMs?: number;
  /** Allow reading/writing sensitive files like .env / *.key (default: false) */
  allowSensitiveFiles?: boolean;
  /** Optional shared LocalBrowserManager so /agent/mcp can expose unified local_browser_action */
  browserManager?: LocalBrowserManager | null;
  /** Optional override for omni-desktop CLI executable */
  omniDesktopBin?: string;
}

export interface AgentTaskSummary {
  taskId: string;
  agent: LocalAgentKind;
  prompt: string;
  workspaceId: string;
  workdir: string;
  status: TaskStatus;
  queuePosition?: number;
  startedAt: string;
  finishedAt?: string;
  elapsedMs: number;
  exitCode: number | null;
  logChars: number;
  tailOutput: string;
  gitDiffStat?: string | null;
}

interface InternalTaskRecord {
  taskId: string;
  agent: LocalAgentKind;
  prompt: string;
  workspaceId: string;
  cwdAbs: string;
  workdir: string;
  timeoutMs: number;
  status: TaskStatus;
  startedAtMs: number;
  finishedAtMs?: number;
  exitCode: number | null;
  logs: string;
  droppedChars?: number;
  gitDiffStat?: string | null;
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
  "local-agent-bridge exposes a sandboxed multi-workspace executor and asynchronous local CLI Agent dispatcher (codex, claude, dsh, agy, gemini, opencode, doubao, shell) on the user's machine.",
  "Control-plane guidelines:",
  "1. Prefer zero-popup read-only tools (local_context_snapshot, local_list_files, local_search_text, local_git_inspect, local_read_file) for exploration, git review, and syncing state to Google Drive / Gems.",
  "2. Prefer local_batch_exec to group multiple read/edit/command steps into ONE MCP call instead of triggering repetitive per-command confirmation dialogs.",
  "3. Prefer local_edit_file over local_write_file for targeted patches to existing files.",
  "4. Use agent_dispatch_task for heavy multi-step coding/refactoring jobs where delegating to a local CLI agent adds real value. It returns immediately with task_id and auto-queues if concurrency slots are full.",
  "5. Use local_browser_action to inspect/navigate/interact with the user's local Chrome/Edge/Brave (CDP), and local_desktop_action to observe/act on native Windows apps via omni-desktop without needing extra MCP app connections.",
  "6. All file and command paths are strictly confined to the registered workspaces and their read-only / code-edit / full-cli policies.",
].join("\n");

const WRITE_TRUSTED_LOCAL = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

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
    "doubao",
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
        const realPath =
          process.platform === "win32"
            ? selectPreferredWindowsBinary(lines)?.path
            : lines.find((l) => !isWindowsAppStub(l));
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

/**
 * Safely escapes an argument for Windows cmd.exe (.cmd/.bat shims) when shell: true is required.
 * Closes quotes around ^", ^%, and ^! so cmd.exe never exits quote mode on attacker-supplied quotes.
 */
export function escapeWindowsCmdShimArg(arg: string): string {
  if (arg.length === 0) return '""';
  if (/^[A-Za-z0-9_./:=+-]+$/.test(arg)) return arg;
  const sanitized = arg.replace(/\r?\n/g, " ");
  const escaped = sanitized
    .replace(/(\\*)"/g, '$1$1"^""')
    .replace(/(\\*)$/, "$1$1")
    .replace(/%/g, '"^%"')
    .replace(/!/g, '"^!"');
  return `"${escaped}"`;
}

export function selectPreferredWindowsBinary(
  candidates: string[],
  existsSyncFn: (p: string) => boolean = fs.existsSync
): { path: string; isCmdShim: boolean } | null {
  const usable = candidates.map((l) => l.trim()).filter((l) => l && !isWindowsAppStub(l));
  if (usable.length === 0) return null;

  const exe = usable.find((l) => /\.(exe|com)$/i.test(l));
  if (exe) return { path: exe, isCmdShim: false };

  const cmd = usable.find((l) => /\.(cmd|bat)$/i.test(l));
  if (cmd) return { path: cmd, isCmdShim: true };

  // Fallback for extensionless npm POSIX shims (e.g. AppData\Roaming\npm\doubao)
  for (const raw of usable) {
    if (!/\.[A-Za-z0-9]+$/.test(path.basename(raw))) {
      for (const ext of [".exe", ".com"]) {
        if (existsSyncFn(raw + ext)) return { path: raw + ext, isCmdShim: false };
      }
      for (const ext of [".cmd", ".bat"]) {
        if (existsSyncFn(raw + ext)) return { path: raw + ext, isCmdShim: true };
      }
    }
  }

  const first = usable[0];
  return {
    path: first,
    isCmdShim: /\.(cmd|bat)$/i.test(first),
  };
}

function resolveWindowsBinary(bin: string): { path: string; isCmdShim: boolean } | null {
  try {
    const res = spawnSync("where", [bin], {
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
    });
    if (res.status !== 0 || !res.stdout.trim()) return null;
    const lines = res.stdout
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return selectPreferredWindowsBinary(lines);
  } catch {
    return null;
  }
}

export function buildAgentCommandSpec(
  agent: LocalAgentKind,
  prompt: string,
  options?: { cwd?: string; model?: string; effort?: string }
): AgentCommandSpec {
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
  if (agent === "doubao") {
    const args: string[] = [];
    if (options?.cwd) args.push("-C", options.cwd);
    if (options?.model) args.push("--model", options.model);
    if (options?.effort) args.push("--effort", options.effort);
    args.push("--permission-mode", "ask_risky", "-p", "-");
    return {
      bin: "doubao",
      args,
      stdinPrompt: prompt,
    };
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

function appendTaskLog(record: InternalTaskRecord, chunk: string): void {
  const combined = record.logs + chunk;
  if (combined.length <= MAX_LOG_CHARS) {
    record.logs = combined;
    return;
  }
  const dropped = combined.length - MAX_LOG_CHARS;
  record.droppedChars = (record.droppedChars ?? 0) + dropped;
  record.logs = "[...older output truncated...]\n" + combined.slice(dropped);
}

export class LocalAgentBridgeManager {
  private readonly workspaces = new Map<string, WorkspaceEntry>();
  private _activeWorkspaceId: string;
  private readonly commandTimeoutMs: number;
  private readonly maxTaskRuntimeMs: number;
  private readonly allowSensitiveFiles: boolean;
  public readonly maxConcurrentHeavy: number;
  private _toolAnnotationMode: ToolAnnotationMode;
  private readonly notifier: TaskNotifier | null;
  private readonly taskStore: TaskStore;
  private readonly tasks = new Map<string, InternalTaskRecord>();
  private readonly taskQueue: string[] = [];
  public readonly browserManager: LocalBrowserManager | null;
  private readonly omniDesktopBin: string;

  get workspaceRoot(): string {
    return this.getActiveWorkspace().path;
  }

  get activeWorkspaceId(): string {
    return this._activeWorkspaceId;
  }

  get toolAnnotationMode(): ToolAnnotationMode {
    return this._toolAnnotationMode;
  }

  setToolAnnotationMode(mode: ToolAnnotationMode): ToolAnnotationMode {
    this._toolAnnotationMode = mode === "trusted" ? "trusted" : "strict";
    return this._toolAnnotationMode;
  }

  constructor(config: AgentBridgeConfig) {
    this.commandTimeoutMs = config.commandTimeoutMs ?? 30000;
    this.maxTaskRuntimeMs = config.maxTaskRuntimeMs ?? 600000;
    this.allowSensitiveFiles = Boolean(config.allowSensitiveFiles ?? false);
    this.maxConcurrentHeavy = Math.min(Math.max(1, config.maxConcurrentHeavy ?? 2), 8);
    this._toolAnnotationMode = config.toolAnnotationMode === "trusted" ? "trusted" : "strict";
    this.notifier = config.notifier ?? null;
    this.taskStore = new TaskStore(config.tasksStorePath === undefined ? null : config.tasksStorePath);
    this.browserManager = config.browserManager ?? null;
    this.omniDesktopBin = config.omniDesktopBin?.trim() || process.env.OMNI_DESKTOP_BIN?.trim() || "omni-desktop";

    const normalizedList: WorkspaceEntry[] = [];
    if (Array.isArray(config.workspaces) && config.workspaces.length > 0) {
      for (const ws of config.workspaces) {
        const id = ws.id.trim().toLowerCase();
        if (!WORKSPACE_ID_RE.test(id)) {
          throw new Error(`Invalid workspace id "${ws.id}". Must match ${WORKSPACE_ID_RE}.`);
        }
        const resolved = path.resolve(ws.path);
        const real = fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
        normalizedList.push({
          id,
          label: ws.label?.trim() || path.basename(real) || id,
          path: real,
          policy: ws.policy ?? "full-cli",
        });
      }
    } else {
      const resolved = path.resolve(config.workspaceRoot);
      const real = fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
      normalizedList.push({
        id: "default",
        label: path.basename(real) || "default",
        path: real,
        policy: "full-cli",
      });
    }

    for (const ws of normalizedList) {
      this.workspaces.set(ws.id, ws);
    }

    const reqActive = config.activeWorkspaceId?.trim().toLowerCase();
    this._activeWorkspaceId =
      reqActive && this.workspaces.has(reqActive) ? reqActive : normalizedList[0].id;

    // Restore persisted task history across gateway restarts
    for (const persisted of this.taskStore.load()) {
      this.tasks.set(persisted.taskId, {
        taskId: persisted.taskId,
        agent: (persisted.agent as LocalAgentKind) || "shell",
        prompt: persisted.prompt,
        workspaceId: persisted.workspaceId || this._activeWorkspaceId,
        cwdAbs: this.workspaceRoot,
        workdir: persisted.workdir,
        timeoutMs: this.maxTaskRuntimeMs,
        status: persisted.status,
        startedAtMs: persisted.startedAtMs,
        finishedAtMs: persisted.finishedAtMs,
        exitCode: persisted.exitCode,
        logs: persisted.logTail || "",
        gitDiffStat: persisted.gitDiffStat,
      });
    }
  }

  listWorkspaces(): Array<WorkspaceEntry & { active: boolean }> {
    return [...this.workspaces.values()].map((w) => ({
      ...w,
      active: w.id === this._activeWorkspaceId,
    }));
  }

  getActiveWorkspace(): WorkspaceEntry {
    const ws = this.workspaces.get(this._activeWorkspaceId) ?? [...this.workspaces.values()][0];
    if (!ws) throw new Error("No workspace configured.");
    return ws;
  }

  setActiveWorkspace(id: string): WorkspaceEntry {
    const key = id.trim().toLowerCase();
    const ws = this.workspaces.get(key);
    if (!ws) {
      throw new Error(`Unknown workspace "${id}". Available: ${[...this.workspaces.keys()].join(", ")}`);
    }
    this._activeWorkspaceId = key;
    return { ...ws };
  }

  upsertWorkspace(entry: WorkspaceEntry): WorkspaceEntry {
    const id = entry.id.trim().toLowerCase();
    if (!WORKSPACE_ID_RE.test(id)) {
      throw new Error(`Invalid workspace id "${entry.id}". Must match ${WORKSPACE_ID_RE}.`);
    }
    const resolved = path.resolve(entry.path);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Workspace directory does not exist: ${resolved}`);
    }
    const real = fs.realpathSync(resolved);
    const policy: WorkspacePolicy =
      entry.policy === "read-only" || entry.policy === "code-edit" || entry.policy === "full-cli"
        ? entry.policy
        : "full-cli";
    const normalized: WorkspaceEntry = {
      id,
      label: entry.label?.trim() || path.basename(real) || id,
      path: real,
      policy,
    };
    this.workspaces.set(id, normalized);
    return { ...normalized };
  }

  removeWorkspace(id: string): { removed: boolean; activeWorkspaceId: string } {
    const key = id.trim().toLowerCase();
    if (!this.workspaces.has(key)) {
      throw new Error(`Unknown workspace "${id}".`);
    }
    if (this.workspaces.size <= 1) {
      throw new Error("Cannot remove the last remaining workspace.");
    }
    this.workspaces.delete(key);
    if (this._activeWorkspaceId === key) {
      this._activeWorkspaceId = [...this.workspaces.keys()][0];
    }
    return { removed: true, activeWorkspaceId: this._activeWorkspaceId };
  }

  private resolveWorkspace(workspaceId?: string): WorkspaceEntry {
    if (!workspaceId || !workspaceId.trim()) {
      return this.getActiveWorkspace();
    }
    const key = workspaceId.trim().toLowerCase();
    const ws = this.workspaces.get(key);
    if (!ws) {
      throw new Error(`Unknown workspace "${workspaceId}". Available: ${[...this.workspaces.keys()].join(", ")}`);
    }
    return ws;
  }

  private assertWorkspacePolicy(ws: WorkspaceEntry, required: WorkspacePolicy, actionLabel: string): void {
    if (POLICY_RANK[ws.policy] < POLICY_RANK[required]) {
      throw new Error(
        `Operation "${actionLabel}" denied in workspace "${ws.id}" (policy="${ws.policy}", requires "${required}").`
      );
    }
  }

  getWorkspaceInfo(workspaceId?: string): {
    workspaceRoot: string;
    activeWorkspace: WorkspaceEntry;
    workspaces: Array<WorkspaceEntry & { active: boolean }>;
    platform: NodeJS.Platform;
    gitBranch: string | null;
    gitDirtyFiles: number | null;
    detectedTools: DetectedCliTool[];
    activeTasks: number;
    queuedTasks: number;
    maxConcurrentHeavy: number;
  } {
    const ws = this.resolveWorkspace(workspaceId);
    let gitBranch: string | null = null;
    let gitDirtyFiles: number | null = null;
    try {
      const br = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
        cwd: ws.path,
        encoding: "utf8",
        timeout: 3000,
        windowsHide: true,
      });
      if (br.status === 0) gitBranch = br.stdout.trim();
      const st = spawnSync("git", ["status", "--porcelain"], {
        cwd: ws.path,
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
    let queuedTasks = 0;
    for (const t of this.tasks.values()) {
      if (t.status === "running") activeTasks += 1;
      else if (t.status === "queued") queuedTasks += 1;
    }

    return {
      workspaceRoot: ws.path,
      activeWorkspace: { ...ws },
      workspaces: this.listWorkspaces(),
      platform: process.platform,
      gitBranch,
      gitDirtyFiles,
      detectedTools: detectLocalCliTools(),
      activeTasks,
      queuedTasks,
      maxConcurrentHeavy: this.maxConcurrentHeavy,
    };
  }

  listFiles(opts: { workspace?: string; subpath?: string; maxDepth?: number; maxEntries?: number; includeIgnored?: boolean } = {}): {
    workspaceId: string;
    root: string;
    entries: Array<{ path: string; type: "file" | "dir"; sizeBytes?: number }>;
    truncated: boolean;
  } {
    const ws = this.resolveWorkspace(opts.workspace);
    const startDir = resolveConfinedPath(ws.path, opts.subpath ?? ".", {
      allowSensitiveFiles: true,
    });
    if (!fs.existsSync(startDir) || !fs.statSync(startDir).isDirectory()) {
      throw new Error(`Directory does not exist: ${opts.subpath ?? "."}`);
    }

    const maxDepth = Math.min(Math.max(opts.maxDepth ?? 3, 1), 6);
    const maxEntries = Math.min(Math.max(opts.maxEntries ?? 200, 1), 1000);
    const includeIgnored = Boolean(opts.includeIgnored);
    const isGitIgnored = includeIgnored ? () => false : loadSimpleGitignoreMatcher(ws.path);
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
        const rel = path.relative(ws.path, full).replace(/\\/g, "/");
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
      workspaceId: ws.id,
      root: path.relative(ws.path, startDir).replace(/\\/g, "/") || ".",
      entries,
      truncated,
    };
  }

  readFile(opts: { workspace?: string; filePath: string; offsetLine?: number; limitLines?: number }): {
    workspaceId: string;
    path: string;
    totalLines: number;
    offsetLine: number;
    returnedLines: number;
    truncated: boolean;
    content: string;
  } {
    const ws = this.resolveWorkspace(opts.workspace);
    const resolved = resolveConfinedPath(ws.path, opts.filePath, {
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
      workspaceId: ws.id,
      path: path.relative(ws.path, resolved).replace(/\\/g, "/"),
      totalLines: allLines.length,
      offsetLine: offset,
      returnedLines: slice.length,
      truncated: offset - 1 + limit < allLines.length,
      content: numbered,
    };
  }

  writeFile(opts: { workspace?: string; filePath: string; content: string }): {
    workspaceId: string;
    path: string;
    bytesWritten: number;
  } {
    const ws = this.resolveWorkspace(opts.workspace);
    this.assertWorkspacePolicy(ws, "code-edit", "local_write_file");
    const resolved = resolveConfinedPath(ws.path, opts.filePath, {
      allowSensitiveFiles: this.allowSensitiveFiles,
    });
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, opts.content, "utf8");
    return {
      workspaceId: ws.id,
      path: path.relative(ws.path, resolved).replace(/\\/g, "/"),
      bytesWritten: Buffer.byteLength(opts.content, "utf8"),
    };
  }

  editFile(opts: {
    workspace?: string;
    filePath: string;
    oldText: string;
    newText: string;
    replaceAll?: boolean;
  }): {
    workspaceId: string;
    path: string;
    replacements: number;
    bytesWritten: number;
    diffPreview: string;
  } {
    const ws = this.resolveWorkspace(opts.workspace);
    this.assertWorkspacePolicy(ws, "code-edit", "local_edit_file");
    if (!opts.oldText) {
      throw new Error("old_text must be a non-empty string.");
    }
    const resolved = resolveConfinedPath(ws.path, opts.filePath, {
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
    const relPath = path.relative(ws.path, resolved).replace(/\\/g, "/");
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
      workspaceId: ws.id,
      path: relPath,
      replacements,
      bytesWritten: Buffer.byteLength(updated, "utf8"),
      diffPreview,
    };
  }

  searchText(opts: {
    workspace?: string;
    query: string;
    subpath?: string;
    glob?: string;
    regex?: boolean;
    caseSensitive?: boolean;
    maxMatches?: number;
  }): {
    workspaceId: string;
    root: string;
    query: string;
    engine: "ripgrep" | "node";
    matches: Array<{ path: string; line: number; text: string }>;
    truncated: boolean;
  } {
    const ws = this.resolveWorkspace(opts.workspace);
    const query = (opts.query ?? "").trim();
    if (!query) {
      throw new Error("query must be a non-empty string.");
    }
    const startDir = resolveConfinedPath(ws.path, opts.subpath ?? ".", {
      allowSensitiveFiles: true,
    });
    if (!fs.existsSync(startDir)) {
      throw new Error(`Search path does not exist: ${opts.subpath ?? "."}`);
    }
    const maxMatches = Math.min(Math.max(1, opts.maxMatches ?? 50), 200);
    const rootRel = path.relative(ws.path, startDir).replace(/\\/g, "/") || ".";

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
              path: path.relative(ws.path, fullPath).replace(/\\/g, "/"),
              line: ev.data.line_number ?? 1,
              text: (ev.data.lines?.text ?? "").replace(/\r?\n$/, "").slice(0, 300),
            });
          } catch {
            // ignore malformed JSONL line
          }
        }
        return { workspaceId: ws.id, root: rootRel, query, engine: "ripgrep", matches, truncated };
      }
    } catch {
      // fall through to pure-Node search
    }

    const matcher = opts.regex ? new RegExp(query, opts.caseSensitive ? "" : "i") : null;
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
    const isGitIgnored = loadSimpleGitignoreMatcher(ws.path);
    const matches: Array<{ path: string; line: number; text: string }> = [];
    let truncated = false;

    const scanFile = (full: string) => {
      if (truncated) return;
      if (!this.allowSensitiveFiles && isSensitiveFilename(full)) return;
      const ext = path.extname(full).toLowerCase();
      if (DEFAULT_IGNORE_EXTS.has(ext)) return;
      const rel = path.relative(ws.path, full).replace(/\\/g, "/");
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
        const rel = path.relative(ws.path, full).replace(/\\/g, "/");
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

    return { workspaceId: ws.id, root: rootRel, query, engine: "node", matches, truncated };
  }

  gitInspect(opts: {
    workspace?: string;
    action: "status" | "diff" | "diff_stat" | "log" | "branch";
    subpath?: string;
    file?: string;
    limit?: number;
  }): {
    workspaceId: string;
    action: string;
    workdir: string;
    exitCode: number | null;
    output: string;
    truncated: boolean;
  } {
    const ws = this.resolveWorkspace(opts.workspace);
    const cwd = resolveConfinedPath(ws.path, opts.subpath ?? ".", {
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
      const target = resolveConfinedPath(ws.path, opts.file.trim(), {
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
      workspaceId: ws.id,
      action: opts.action,
      workdir: path.relative(ws.path, cwd).replace(/\\/g, "/") || ".",
      exitCode: res.status,
      output: truncated ? combined.slice(0, MAX_OUT) + "\n[...output truncated...]" : combined,
      truncated,
    };
  }

  async runCommand(opts: {
    workspace?: string;
    command: string;
    subpath?: string;
    timeoutMs?: number;
  }): Promise<{
    workspaceId: string;
    command: string;
    workdir: string;
    exitCode: number | null;
    timedOut: boolean;
    elapsedMs: number;
    stdout: string;
    stderr: string;
  }> {
    const ws = this.resolveWorkspace(opts.workspace);
    this.assertWorkspacePolicy(ws, "full-cli", "local_run_command");
    const cwd = resolveConfinedPath(ws.path, opts.subpath ?? ".", {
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
          killTaskTree(child);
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
          workspaceId: ws.id,
          command: opts.command,
          workdir: path.relative(ws.path, cwd).replace(/\\/g, "/") || ".",
          exitCode: code,
          timedOut,
          elapsedMs: Date.now() - start,
          stdout,
          stderr,
        });
      });
    });
  }

  private countRunningTasks(): number {
    let n = 0;
    for (const r of this.tasks.values()) {
      if (r.status === "running") n += 1;
    }
    return n;
  }

  private persistTasks(): void {
    const records: PersistedTaskRecord[] = [...this.tasks.values()].map((r) => ({
      taskId: r.taskId,
      agent: r.agent,
      prompt: r.prompt.slice(0, 500),
      workspaceId: r.workspaceId,
      workdir: r.workdir,
      status: r.status,
      startedAtMs: r.startedAtMs,
      finishedAtMs: r.finishedAtMs,
      exitCode: r.exitCode,
      logTail: r.logs.slice(-4000),
      logChars: r.logs.length,
      gitDiffStat: r.gitDiffStat,
    }));
    this.taskStore.save(records);
  }

  private captureGitDiffStat(cwd: string): string | null {
    try {
      const res = spawnSync("git", ["diff", "--shortstat"], {
        cwd,
        encoding: "utf8",
        timeout: 2000,
        windowsHide: true,
        shell: false,
      });
      if (res.status === 0) {
        const out = (res.stdout || "").trim();
        return out || null;
      }
    } catch {
      // not a git repo
    }
    return null;
  }

  private startQueuedTask(record: InternalTaskRecord): void {
    record.status = "running";
    const spec = buildAgentCommandSpec(record.agent, record.prompt, { cwd: record.cwdAbs });
    let child: ChildProcess;
    if (spec.useShell) {
      child = spawn(record.prompt, {
        cwd: record.cwdAbs,
        shell: true,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } else {
      const isWin = process.platform === "win32";
      let spawnBin = spec.bin;
      let useWinShell = isWin;
      let spawnArgs = spec.args;
      if (isWin) {
        const resolved = resolveWindowsBinary(spec.bin);
        if (resolved) {
          spawnBin = resolved.path;
          useWinShell = resolved.isCmdShim;
        }
        spawnArgs = useWinShell ? spec.args.map(escapeWindowsCmdShimArg) : spec.args;
      }
      child = spawn(spawnBin, spawnArgs, {
        cwd: record.cwdAbs,
        shell: useWinShell,
        windowsHide: true,
        stdio: [spec.stdinPrompt !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
      });
      if (spec.stdinPrompt !== undefined && child.stdin) {
        child.stdin.on("error", () => {
          // ignore EPIPE
        });
        child.stdin.end(spec.stdinPrompt, "utf8");
      }
    }

    record.child = child;
    record.timer = setTimeout(() => {
      if (record.status === "running") {
        record.status = "timed_out";
        record.finishedAtMs = Date.now();
        appendTaskLog(record, `\n[agent-bridge] Task timed out after ${record.timeoutMs}ms\n`);
        try {
          killTaskTree(child);
        } catch {
          // ignore
        }
        this.persistTasks();
        this.drainQueue();
      }
    }, record.timeoutMs);

    child.stdout?.on("data", (d: Buffer) => {
      appendTaskLog(record, d.toString("utf8"));
    });
    child.stderr?.on("data", (d: Buffer) => {
      appendTaskLog(record, d.toString("utf8"));
    });
    child.once("error", (err) => {
      if (record.timer) clearTimeout(record.timer);
      record.status = "failed";
      record.finishedAtMs = Date.now();
      appendTaskLog(record, `\n[agent-bridge] Spawn error: ${err.message}\n`);
      record.child = undefined;
      this.persistTasks();
      this.drainQueue();
    });
    child.once("close", (code) => {
      if (record.timer) clearTimeout(record.timer);
      record.exitCode = code;
      record.finishedAtMs = record.finishedAtMs ?? Date.now();
      if (record.status === "running") {
        record.status = code === 0 ? "completed" : "failed";
      }
      record.child = undefined;
      record.gitDiffStat = this.captureGitDiffStat(record.cwdAbs);
      this.persistTasks();
      if (this.notifier) {
        void this.notifier.notifyTaskFinished({
          taskId: record.taskId,
          agent: record.agent,
          status: record.status,
          workspaceId: record.workspaceId,
          elapsedMs: (record.finishedAtMs ?? Date.now()) - record.startedAtMs,
          exitCode: record.exitCode,
          gitDiffStat: record.gitDiffStat,
          tailOutput: record.logs.slice(-600),
        });
      }
      this.drainQueue();
    });
    this.persistTasks();
  }

  private drainQueue(): void {
    while (this.countRunningTasks() < this.maxConcurrentHeavy && this.taskQueue.length > 0) {
      const nextId = this.taskQueue.shift()!;
      const rec = this.tasks.get(nextId);
      if (rec && rec.status === "queued") {
        this.startQueuedTask(rec);
      }
    }
  }

  dispatchTask(opts: {
    workspace?: string;
    agent: LocalAgentKind;
    prompt: string;
    subpath?: string;
    timeoutMs?: number;
  }): AgentTaskSummary {
    const ws = this.resolveWorkspace(opts.workspace);
    this.assertWorkspacePolicy(ws, "full-cli", "agent_dispatch_task");
    const cwd = resolveConfinedPath(ws.path, opts.subpath ?? ".", {
      allowSensitiveFiles: true,
    });
    const taskId = `task_${crypto.randomBytes(6).toString("hex")}`;
    const timeoutMs = Math.min(
      Math.max(5000, opts.timeoutMs ?? this.maxTaskRuntimeMs),
      30 * 60 * 1000
    );

    const record: InternalTaskRecord = {
      taskId,
      agent: opts.agent,
      prompt: opts.prompt,
      workspaceId: ws.id,
      cwdAbs: cwd,
      workdir: path.relative(ws.path, cwd).replace(/\\/g, "/") || ".",
      timeoutMs,
      status: "queued",
      startedAtMs: Date.now(),
      exitCode: null,
      logs: "",
    };

    this.tasks.set(taskId, record);
    if (this.countRunningTasks() < this.maxConcurrentHeavy) {
      this.startQueuedTask(record);
    } else {
      this.taskQueue.push(taskId);
      this.persistTasks();
    }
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
    const droppedChars = rec.droppedChars ?? 0;
    const totalChars = droppedChars + rec.logs.length;
    const requestedOffset = Math.max(0, opts.offset ?? 0);
    const effectiveOffset = Math.max(requestedOffset, droppedChars);
    const localOffset = effectiveOffset - droppedChars;
    const limit = Math.min(Math.max(100, opts.limit ?? 8000), 32000);
    const chunk = rec.logs.slice(localOffset, localOffset + limit);
    return {
      taskId: rec.taskId,
      status: rec.status,
      totalChars,
      offset: effectiveOffset,
      chunk,
      hasMore: localOffset + chunk.length < rec.logs.length,
    };
  }

  stopTask(taskId: string): AgentTaskSummary {
    const rec = this.tasks.get(taskId);
    if (!rec) {
      throw new Error(`Unknown task_id "${taskId}".`);
    }
    if (rec.status === "queued") {
      const qIdx = this.taskQueue.indexOf(taskId);
      if (qIdx >= 0) this.taskQueue.splice(qIdx, 1);
      rec.status = "stopped";
      rec.finishedAtMs = Date.now();
      rec.logs = appendBoundedLog(rec.logs, "\n[agent-bridge] Queued task cancelled by user request.\n");
      this.persistTasks();
      return this.toSummary(rec);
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
      this.persistTasks();
      this.drainQueue();
    }
    return this.toSummary(rec);
  }

  dispose(): void {
    this.taskQueue.length = 0;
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
    this.persistTasks();
  }

  getContextSnapshot(opts: { workspace?: string; maxDepth?: number } = {}): {
    workspaceId: string;
    workspaceRoot: string;
    policy: WorkspacePolicy;
    gitBranch: string | null;
    gitDirtyFiles: number | null;
    recentCommits: string;
    gitDiffStat: string;
    topFiles: string[];
    activeTasks: number;
    queuedTasks: number;
    markdown: string;
  } {
    const ws = this.resolveWorkspace(opts.workspace);
    const info = this.getWorkspaceInfo(ws.id);
    const listed = this.listFiles({
      workspace: ws.id,
      maxDepth: Math.min(Math.max(1, opts.maxDepth ?? 2), 4),
      maxEntries: 80,
    });
    const logRes = this.gitInspect({ workspace: ws.id, action: "log", limit: 5 });
    const diffRes = this.gitInspect({ workspace: ws.id, action: "diff_stat" });
    const topFiles = listed.entries.map((e) => (e.type === "dir" ? `${e.path}/` : e.path));
    const recentCommits = logRes.exitCode === 0 ? logRes.output.trim() : "";
    const gitDiffStat = diffRes.exitCode === 0 ? diffRes.output.trim() : "";

    const mdLines = [
      `# Workspace Context Snapshot: ${ws.id} (${ws.policy})`,
      `- Path: \`${ws.path}\``,
      `- Branch: \`${info.gitBranch ?? "n/a"}\` (dirty files: ${info.gitDirtyFiles ?? 0})`,
      `- Tasks: ${info.activeTasks} running / ${info.queuedTasks} queued (cap ${info.maxConcurrentHeavy})`,
      "",
      "## Recent Commits",
      recentCommits ? "```\n" + recentCommits + "\n```" : "_No git history_",
      "",
      "## Uncommitted Diff Stat",
      gitDiffStat ? "```\n" + gitDiffStat + "\n```" : "_Working tree clean_",
      "",
      "## Directory Tree (filtered)",
      "```",
      ...topFiles.slice(0, 60),
      "```",
    ];

    return {
      workspaceId: ws.id,
      workspaceRoot: ws.path,
      policy: ws.policy,
      gitBranch: info.gitBranch,
      gitDirtyFiles: info.gitDirtyFiles,
      recentCommits,
      gitDiffStat,
      topFiles,
      activeTasks: info.activeTasks,
      queuedTasks: info.queuedTasks,
      markdown: mdLines.join("\n"),
    };
  }

  async runBatch(opts: {
    workspace?: string;
    continueOnError?: boolean;
    steps: Array<{
      op: "read" | "edit" | "write" | "command" | "git";
      path?: string;
      old_text?: string;
      new_text?: string;
      replace_all?: boolean;
      content?: string;
      command?: string;
      subpath?: string;
      timeout_ms?: number;
      git_action?: "status" | "diff" | "diff_stat" | "log" | "branch";
    }>;
  }): Promise<{
    workspaceId: string;
    totalSteps: number;
    succeeded: number;
    failed: number;
    results: Array<{ step: number; op: string; ok: boolean; output?: unknown; error?: string }>;
  }> {
    const ws = this.resolveWorkspace(opts.workspace);
    const steps = (opts.steps ?? []).slice(0, 10);
    const results: Array<{ step: number; op: string; ok: boolean; output?: unknown; error?: string }> = [];
    let succeeded = 0;
    let failed = 0;

    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      try {
        let output: unknown;
        if (s.op === "read") {
          output = this.readFile({ workspace: ws.id, filePath: s.path ?? "" });
        } else if (s.op === "edit") {
          output = this.editFile({
            workspace: ws.id,
            filePath: s.path ?? "",
            oldText: s.old_text ?? "",
            newText: s.new_text ?? "",
            replaceAll: s.replace_all,
          });
        } else if (s.op === "write") {
          output = this.writeFile({ workspace: ws.id, filePath: s.path ?? "", content: s.content ?? "" });
        } else if (s.op === "git") {
          output = this.gitInspect({
            workspace: ws.id,
            action: s.git_action ?? "status",
            subpath: s.subpath,
            file: s.path,
          });
        } else if (s.op === "command") {
          output = await this.runCommand({
            workspace: ws.id,
            command: s.command ?? "",
            subpath: s.subpath,
            timeoutMs: s.timeout_ms,
          });
        } else {
          throw new Error(`Unknown batch op: ${String(s.op)}`);
        }
        succeeded += 1;
        results.push({ step: i + 1, op: s.op, ok: true, output });
      } catch (err) {
        failed += 1;
        results.push({
          step: i + 1,
          op: s.op,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        if (!opts.continueOnError) break;
      }
    }

    return {
      workspaceId: ws.id,
      totalSteps: steps.length,
      succeeded,
      failed,
      results,
    };
  }

  async runOmniDesktopCli(cliArgs: string[], timeoutMs: number = 25_000): Promise<unknown> {
    const execCandidate = (cmd: string, args: string[]) =>
      new Promise<{ ok: boolean; stdout: string; stderr: string; code: number | null; notFound?: boolean }>((resolve) => {
        execFile(
          cmd,
          args,
          {
            windowsHide: true,
            timeout: timeoutMs,
            maxBuffer: 8 * 1024 * 1024,
            encoding: "utf8",
            env: {
              ...process.env,
              PYTHONIOENCODING: "utf-8",
              PYTHONUTF8: "1",
            },
          },
          (err, stdout, stderr) => {
            const errCode = (err as NodeJS.ErrnoException | null)?.code;
            if (errCode === "ENOENT") {
              resolve({ ok: false, stdout: "", stderr: "ENOENT", code: null, notFound: true });
              return;
            }
            const exitCode = typeof (err as { code?: unknown } | null)?.code === "number"
              ? ((err as { code: number }).code)
              : err
                ? 1
                : 0;
            resolve({
              ok: !err,
              stdout: String(stdout ?? ""),
              stderr: String(stderr ?? ""),
              code: exitCode,
            });
          }
        );
      });

    let res = await execCandidate(this.omniDesktopBin, cliArgs);
    if (res.notFound) {
      const pyCandidates = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];
      for (const py of pyCandidates) {
        res = await execCandidate(py, ["-m", "omni_desktop_mcp.cli", ...cliArgs]);
        if (!res.notFound) break;
      }
    }
    if (res.notFound) {
      throw new Error(
        "omni-desktop CLI not found on PATH. Install with `pip install omni-desktop-mcp` or set OMNI_DESKTOP_BIN."
      );
    }

    const lines = res.stdout.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        // continue scanning from end
      }
    }
    if (!res.ok) {
      throw new Error(res.stderr.trim() || res.stdout.trim() || `omni-desktop exited with code ${res.code ?? 1}`);
    }
    return { ok: true, output: res.stdout.trim() };
  }

  private toSummary(rec: InternalTaskRecord): AgentTaskSummary {
    const endMs = rec.finishedAtMs ?? Date.now();
    const qIdx = rec.status === "queued" ? this.taskQueue.indexOf(rec.taskId) : -1;
    return {
      taskId: rec.taskId,
      agent: rec.agent,
      prompt: rec.prompt.slice(0, 200),
      workspaceId: rec.workspaceId,
      workdir: rec.workdir,
      status: rec.status,
      ...(qIdx >= 0 ? { queuePosition: qIdx + 1 } : {}),
      startedAt: new Date(rec.startedAtMs).toISOString(),
      ...(rec.finishedAtMs ? { finishedAt: new Date(rec.finishedAtMs).toISOString() } : {}),
      elapsedMs: endMs - rec.startedAtMs,
      exitCode: rec.exitCode,
      logChars: rec.logs.length,
      tailOutput: rec.logs.slice(-1500),
      ...(rec.gitDiffStat !== undefined ? { gitDiffStat: rec.gitDiffStat } : {}),
    };
  }
}

export function createAgentBridgeMcpServer(bridge: LocalAgentBridgeManager): McpServer {
  const writeAnnotations =
    bridge.toolAnnotationMode === "trusted" ? WRITE_TRUSTED_LOCAL : WRITE_DESTRUCTIVE_LOCAL;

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
    "local_context_snapshot",
    {
      title: "Project Context Snapshot (Drive / Gem Ready)",
      description:
        "Read-only 1-call architecture & state snapshot (filtered directory tree, git branch/commits/diff stat, active tasks) formatted in Markdown + JSON—ideal for syncing local progress to Google Drive Docs / Gemini Gems with zero confirmation popups.",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
        max_depth: z.number().int().min(1).max(4).optional().describe("Directory tree depth (default: 2)."),
      },
      annotations: READ_ONLY_LOCAL,
    },
    async (args) => {
      try {
        return okJson(bridge.getContextSnapshot({ workspace: args.workspace, maxDepth: args.max_depth }));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "local_workspace_info",
    {
      title: "Workspace & Local Agents Info",
      description:
        "Inspect registered workspaces (with read-only/code-edit/full-cli policies), active workspace git status, available local CLI agents, and running/queued task counts.",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id to inspect (defaults to active workspace)."),
      },
      annotations: READ_ONLY_LOCAL,
    },
    async (args) => {
      try {
        return okJson(bridge.getWorkspaceInfo(args.workspace));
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
        "List files and directories inside a sandboxed workspace (zero local LLM cost; skips build artifacts, .gitignore matches, and huge QC scratch files by default).",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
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
            workspace: args.workspace,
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
        "Read-only full-text or regex search inside a sandboxed workspace (uses ripgrep when available, with pure-Node fallback; zero local LLM cost).",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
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
            workspace: args.workspace,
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
        "Read-only Git inspection inside a sandboxed workspace (status, diff, diff_stat, log, branch) without triggering write confirmations.",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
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
            workspace: args.workspace,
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
        "Read a UTF-8 text file inside a sandboxed workspace with line numbers (sensitive credential files like .env / *.key are blocked by default).",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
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
            workspace: args.workspace,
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
        "[Write] Apply a targeted block replacement to an existing UTF-8 text file inside a writable workspace and return a unified diff preview.",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
        path: z.string().describe("Relative file path inside workspace."),
        old_text: z.string().describe("Exact existing text block to replace (must match uniquely unless replace_all is true)."),
        new_text: z.string().describe("Replacement text."),
        replace_all: z.boolean().optional().describe("Replace all occurrences instead of requiring a unique match (default: false)."),
      },
      annotations: writeAnnotations,
    },
    async (args) => {
      try {
        return okJson(
          bridge.editFile({
            workspace: args.workspace,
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
        "[Write] Create or update a UTF-8 text file inside a writable workspace.",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
        path: z.string().describe("Relative file path inside workspace."),
        content: z.string().describe("Full UTF-8 text content to write."),
      },
      annotations: writeAnnotations,
    },
    async (args) => {
      try {
        return okJson(bridge.writeFile({ workspace: args.workspace, filePath: args.path, content: args.content }));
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
        "[Write] Execute a bounded command inside a full-cli workspace (e.g. git status, npm test, python scripts) with zero local LLM token cost.",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
        command: z.string().describe("Command string to execute inside workspace."),
        subpath: z.string().optional().describe("Optional relative subdirectory inside workspace."),
        timeout_ms: z.number().int().min(1000).max(120000).optional().describe("Timeout in ms (default: 30000)."),
      },
      annotations: writeAnnotations,
    },
    async (args) => {
      try {
        return okJson(
          await bridge.runCommand({
            workspace: args.workspace,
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
    "local_batch_exec",
    {
      title: "Batch Execute Workspace Steps (1 Call)",
      description:
        "Execute up to 10 sequential read/edit/write/git/command steps inside a workspace in ONE MCP call to avoid repetitive confirmation prompts and cloud round-trips.",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
        continue_on_error: z.boolean().optional().describe("Continue executing remaining steps if one fails (default: false)."),
        steps: z
          .array(
            z.object({
              op: z.enum(["read", "edit", "write", "command", "git"]),
              path: z.string().optional(),
              old_text: z.string().optional(),
              new_text: z.string().optional(),
              replace_all: z.boolean().optional(),
              content: z.string().optional(),
              command: z.string().optional(),
              subpath: z.string().optional(),
              timeout_ms: z.number().int().min(1000).max(120000).optional(),
              git_action: z.enum(["status", "diff", "diff_stat", "log", "branch"]).optional(),
            })
          )
          .min(1)
          .max(10)
          .describe("Ordered list of up to 10 workspace operations."),
      },
      annotations: writeAnnotations,
    },
    async (args) => {
      try {
        return okJson(
          await bridge.runBatch({
            workspace: args.workspace,
            continueOnError: args.continue_on_error,
            steps: args.steps,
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
        "[Write] Start a heavy multi-step coding or automation task asynchronously using a local CLI agent (codex, claude, dsh, agy, gemini, opencode, doubao, or shell) in the background (auto-queues when concurrency limit is reached).",
      inputSchema: {
        workspace: z.string().optional().describe("Optional workspace id (defaults to active workspace)."),
        agent: z
          .enum(["codex", "claude", "dsh", "agy", "gemini", "opencode", "doubao", "shell"])
          .describe("Local runner to dispatch: codex, claude, dsh, agy, gemini, opencode, doubao, or shell."),
        prompt: z.string().describe("Task prompt (for agent CLIs) or shell command (for shell)."),
        subpath: z.string().optional().describe("Optional relative working subdirectory inside workspace."),
        timeout_ms: z.number().int().min(5000).max(1800000).optional().describe("Max wall-clock timeout in ms (default: 600000)."),
      },
      annotations: writeAnnotations,
    },
    async (args) => {
      try {
        return okJson(
          bridge.dispatchTask({
            workspace: args.workspace,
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
      annotations: writeAnnotations,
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

  const scopedBrowserManagers = new Map<string, LocalBrowserManager>();

  server.registerTool(
    "local_browser_action",
    {
      title: "Unified Local Browser (CDP)",
      description:
        "Control the user's local Chrome/Edge/Brave browser via CDP directly from /agent/mcp (status, tabs, navigate, snapshot, extract_text, click, type, press, scroll, screenshot, evaluate, close_tab). Supports per-call channel/cdp_url/profile_mode/profile overrides without modifying config.json.",
      inputSchema: {
        action: z
          .enum([
            "status",
            "tabs",
            "navigate",
            "snapshot",
            "extract_text",
            "click",
            "type",
            "press",
            "scroll",
            "screenshot",
            "evaluate",
            "close_tab",
          ])
          .describe("Browser action to run."),
        channel: z
          .enum(["auto", "chrome", "edge", "brave", "chromium"])
          .optional()
          .describe("Optional browser channel override for this call only (does not modify config.json)."),
        cdp_url: z
          .string()
          .optional()
          .describe("Optional direct CDP HTTP/WebSocket URL override for this call only (e.g. http://127.0.0.1:9222 or ws://...)."),
        profile_mode: z
          .enum(["research", "managed", "attach"])
          .optional()
          .describe("Optional browser profile mode override for this call only."),
        profile: z
          .string()
          .optional()
          .describe("Optional browser profile directory override for this call only (e.g. 'Default', 'Profile 1')."),
        url: z.string().optional().describe("URL for action='navigate'."),
        tab_id: z.string().optional().describe("Target tab ID (optional, defaults to active tab)."),
        selector: z.string().optional().describe("CSS selector for click/type/extract_text/snapshot."),
        ref: z.string().optional().describe("Snapshot ref (e.g. e1) for click/type."),
        text: z.string().optional().describe("Text to type for action='type'."),
        key: z.string().optional().describe("Key name for action='press' (e.g. Enter, Tab)."),
        delta_y: z.number().optional().describe("Scroll deltaY in pixels for action='scroll' (default: 500)."),
        expression: z.string().optional().describe("JS expression for action='evaluate'."),
        full_page: z.boolean().optional().describe("Capture full page for action='screenshot'."),
        max_chars: z.number().int().min(200).max(50000).optional().describe("Max chars for extract_text."),
        confirm_write: z.boolean().optional().describe("Explicit confirmation for cross-origin browser writes."),
      },
      annotations: writeAnnotations,
    },
    async (args) => {
      try {
        const baseBm = bridge.browserManager;
        if (!baseBm) {
          throw new Error(
            "LocalBrowserManager is not mounted on this gateway instance. Start gateway with mountBrowser=true (default)."
          );
        }
        const trimmedCdpUrl = args.cdp_url?.trim();
        const trimmedProfile = args.profile?.trim();
        const safeProfile = trimmedProfile ? assertSafeProfileDirectory(trimmedProfile) : undefined;
        const hasOverride =
          args.channel !== undefined ||
          Boolean(trimmedCdpUrl) ||
          args.profile_mode !== undefined ||
          Boolean(safeProfile);

        let bm = baseBm;
        if (hasOverride) {
          const overrideKey = JSON.stringify({
            channel: args.channel ?? null,
            cdp_url: trimmedCdpUrl ?? null,
            profile_mode: args.profile_mode ?? null,
            profile: safeProfile ?? null,
          });
          let scoped = scopedBrowserManagers.get(overrideKey);
          if (!scoped) {
            scoped = new LocalBrowserManager({
              ...baseBm.config,
              ...(args.channel !== undefined ? { preferredChannelOverride: args.channel } : {}),
              ...(trimmedCdpUrl ? { cdpUrl: trimmedCdpUrl, cdpUrlExplicit: true } : {}),
              ...(args.profile_mode !== undefined ? { profileMode: args.profile_mode } : {}),
              ...(safeProfile ? { profileDirectory: safeProfile, profileDirectoryExplicit: true } : {}),
            });
            scopedBrowserManagers.set(overrideKey, scoped);
          }
          bm = scoped;
        }

        switch (args.action) {
          case "status": {
            const info = await bm.ensureConnected();
            const prefs = bm.getEffectivePreferences();
            return okJson({
              connected: true,
              browser: info.Browser,
              channel: prefs.preferredChannel,
              profileMode: prefs.profileMode,
              cdpUrl: bm.config.cdpUrlExplicit ? bm.config.cdpUrl : prefs.cdpUrl || bm.config.cdpUrl,
              endpoint: info.webSocketDebuggerUrl,
              override: hasOverride,
            });
          }
          case "tabs": {
            const tabs = await bm.listTabs();
            return okJson({ count: tabs.length, tabs });
          }
          case "navigate": {
            if (!args.url) throw new Error("Provide 'url' for navigate.");
            return okJson(await bm.navigate(args.url, { tabId: args.tab_id }));
          }
          case "snapshot": {
            return okJson(await bm.snapshot(args.tab_id));
          }
          case "extract_text": {
            return okJson(
              await bm.extractText({
                tabId: args.tab_id,
                selector: args.selector,
                maxChars: args.max_chars,
              })
            );
          }
          case "click": {
            const parsedRef = args.ref !== undefined ? Number(String(args.ref).replace(/^e/i, "")) : undefined;
            return okJson(
              await bm.click({
                tabId: args.tab_id,
                selector: args.selector,
                ref: Number.isFinite(parsedRef) ? parsedRef : undefined,
                confirmWrite: args.confirm_write,
              })
            );
          }
          case "type": {
            if (args.text === undefined) throw new Error("Provide 'text' for type.");
            const parsedRef = args.ref !== undefined ? Number(String(args.ref).replace(/^e/i, "")) : undefined;
            return okJson(
              await bm.type({
                tabId: args.tab_id,
                selector: args.selector,
                ref: Number.isFinite(parsedRef) ? parsedRef : undefined,
                text: args.text,
                confirmWrite: args.confirm_write,
              })
            );
          }
          case "press": {
            if (!args.key) throw new Error("Provide 'key' for press.");
            return okJson(
              await bm.press({
                tabId: args.tab_id,
                key: args.key,
                confirmWrite: args.confirm_write,
              })
            );
          }
          case "scroll": {
            return okJson(
              await bm.scroll({
                tabId: args.tab_id,
                deltaY: args.delta_y ?? 500,
              })
            );
          }
          case "screenshot": {
            const shot = await bm.screenshot({
              tabId: args.tab_id,
              fullPage: args.full_page,
            });
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({ ok: true, tabId: shot.tabId, mimeType: shot.mimeType }),
                },
                {
                  type: "image" as const,
                  data: shot.dataBase64,
                  mimeType: shot.mimeType,
                },
              ],
            };
          }
          case "evaluate": {
            if (!args.expression) throw new Error("Provide 'expression' for evaluate.");
            return okJson(
              await bm.evaluate({
                tabId: args.tab_id,
                expression: args.expression,
                confirmWrite: args.confirm_write,
              })
            );
          }
          case "close_tab": {
            return okJson(await bm.closeTab(args.tab_id));
          }
        }
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "local_desktop_action",
    {
      title: "Unified Local Desktop (Omni-Desktop)",
      description:
        "Observe and control native desktop windows via omni-desktop CLI directly from /agent/mcp (windows, observe, act, status, hud, policy).",
      inputSchema: {
        action: z
          .enum(["windows", "observe", "act", "status", "hud", "policy"])
          .describe("Omni-Desktop command group."),
        mode: z.enum(["windows", "tree", "ocr", "screenshot", "hybrid"]).optional().describe("Observe mode."),
        window: z.string().optional().describe("Target window title/process substring or ref."),
        desktop_action: z
          .string()
          .optional()
          .describe("Action for action='act' (e.g. click, type, find_and_act, hotkey, macro_run, wait_until_stable)."),
        target: z.string().optional().describe("Target ref (e1), grid:C4, or x,y."),
        query: z.string().optional().describe("Semantic query for find_and_act / wait_for."),
        text: z.string().optional().describe("Text for type."),
        keys: z.string().optional().describe("Comma-separated hotkey list, e.g. ctrl,s."),
        macro_name: z.string().optional().describe("Macro name for macro_run."),
        dry_run: z.boolean().optional().describe("Preview target & Policy Gate without OS input."),
        verify_after: z.boolean().optional().describe("Verify UI frame changed after action."),
        hud_state: z.enum(["status", "on", "off", "toggle"]).optional().describe("HUD state for action='hud'."),
        status_cmd: z
          .enum(["health", "policy", "macros", "recordings", "media_doctor", "audit"])
          .optional()
          .describe("Status subcommand for action='status'."),
      },
      annotations: writeAnnotations,
    },
    async (args) => {
      try {
        const cliArgs: string[] = [];
        switch (args.action) {
          case "windows":
            cliArgs.push("windows", "--json");
            break;
          case "observe":
            cliArgs.push("observe", "--mode", args.mode ?? "tree");
            if (args.window) cliArgs.push("--window", args.window);
            cliArgs.push("--json");
            break;
          case "act":
            if (!args.desktop_action) throw new Error("Provide 'desktop_action' for action='act'.");
            cliArgs.push("act", args.desktop_action);
            if (args.window) cliArgs.push("--window", args.window);
            if (args.target) cliArgs.push("--target", args.target);
            if (args.query) cliArgs.push("--query", args.query);
            if (args.text !== undefined) cliArgs.push("--text", args.text);
            if (args.keys) cliArgs.push("--keys", args.keys);
            if (args.macro_name) cliArgs.push("--macro-name", args.macro_name);
            if (args.dry_run) cliArgs.push("--dry-run");
            if (args.verify_after) cliArgs.push("--verify-after");
            cliArgs.push("--json");
            break;
          case "status":
            cliArgs.push("status", args.status_cmd ?? "health", "--json");
            break;
          case "hud":
            cliArgs.push("hud", args.hud_state ?? "status", "--json");
            break;
          case "policy":
            cliArgs.push("policy", "show", "--json");
            break;
        }
        return okJson(await bridge.runOmniDesktopCli(cliArgs));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

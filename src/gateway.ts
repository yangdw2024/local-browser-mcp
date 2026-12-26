import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { createAgentBridgeMcpServer, LocalAgentBridgeManager } from "./agent-bridge.js";
import { AuditLedger, extractRpcAuditMeta, getDefaultAuditLogPath } from "./audit-log.js";
import { LocalBrowserManager } from "./cdp-client.js";
import { createDefaultConfig, createMcpServer, PACKAGE_VERSION } from "./mcp-server.js";
import { TaskNotifier } from "./notifier.js";
import {
  getDefaultOAuthSecretPath,
  HttpAuthController,
  isLoopbackAddress,
  loadPersistedAdminToken,
  savePersistedAdminToken,
  writeFileAtomicSync,
} from "./oauth.js";
import {
  HttpPayloadError,
  isHostAllowedForHttp,
  isOriginAllowedForHttp,
  readJsonBody,
} from "./transports.js";
import type { GatewayConfig, GatewayToolProfileConfig, GatewayUpstreamConfig, ServerConfig } from "./types.js";

const ROUTE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;

function compileToolGlob(pattern: string): RegExp {
  const escaped = pattern.trim().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

/** Evaluate whether a tool name is exposed by a gateway tool profile (include globs then exclude globs). */
export function isToolAllowedByProfile(
  toolName: string,
  profile: Pick<GatewayToolProfileConfig, "includeTools" | "excludeTools">
): boolean {
  const include = (profile.includeTools ?? []).map((p) => p.trim()).filter(Boolean);
  if (include.length > 0 && !include.some((p) => compileToolGlob(p).test(toolName))) return false;
  const exclude = (profile.excludeTools ?? []).map((p) => p.trim()).filter(Boolean);
  if (exclude.some((p) => compileToolGlob(p).test(toolName))) return false;
  return true;
}

export function normalizeProfileSourceRoute(raw: string): string {
  const trimmed = raw.trim();
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withSlash.endsWith("/mcp") ? withSlash : `${withSlash.replace(/\/+$/, "")}/mcp`;
}

const FORWARDED_PROXY_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "forwarded",
  "cf-connecting-ip",
  "cf-ray",
  "cf-visitor",
  "x-real-ip",
  "via",
  "tailscale-user-login",
] as const;

function splitCommandArgs(raw: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < raw.length && (raw[i + 1] === '"' || raw[i + 1] === "\\")) {
        cur += raw[++i];
      } else {
        cur += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        out.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

export interface GatewayPidRecord {
  pid: number;
  port: number;
  host: string;
  version: string;
  startedAt: string;
  workspace?: string;
  publicUrl?: string;
  adminToken: string;
}

export interface RouteRuntimeState {
  route: string;
  kind: "browser" | "agent" | "upstream" | "profile";
  label: string;
  enabled: boolean;
  leaseExpiresAt: number | null;
  requestCount: number;
  errorCount: number;
  lastCallAt: number | null;
  lastLatencyMs: number | null;
  upstreamStatus?: "connected" | "idle" | "restarting" | "degraded" | "disabled";
  upstreamRestarts?: number;
  upstreamLastError?: string | null;
}

export function getDefaultGatewayConfigPath(): string {
  return path.join(os.homedir(), ".local-browser-mcp", "gateway.json");
}

export function getDefaultGatewayPidPath(): string {
  return path.join(os.homedir(), ".local-browser-mcp", "gateway.pid");
}

export function readGatewayPidRecord(pidPath: string = getDefaultGatewayPidPath()): GatewayPidRecord | null {
  if (!pidPath || !fs.existsSync(pidPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(pidPath, "utf8")) as Partial<GatewayPidRecord>;
    if (
      typeof parsed.pid === "number" &&
      typeof parsed.port === "number" &&
      typeof parsed.adminToken === "string" &&
      parsed.adminToken.length >= 16
    ) {
      return parsed as GatewayPidRecord;
    }
  } catch {
    // ignore corrupt pid file
  }
  return null;
}

export function initSampleGatewayConfig(filePath: string = getDefaultGatewayConfigPath()): string {
  const sample = {
    port: 8765,
    host: "127.0.0.1",
    publicUrl: "",
    mountBrowser: true,
    mountAgent: false,
    agentWorkspace: ".",
    legacyRootAlias: false,
    auth: {
      mode: "oauth",
      accessTokenTtlSec: 43200,
      refreshTokenTtlSec: 7776000,
      refreshGraceSec: 120,
    },
    upstreams: [
      {
        route: "desktop",
        name: "Local Desktop MCP (example — disabled until enabled: true)",
        command: "npx",
        args: ["-y", "your-desktop-mcp-package"],
        enabled: false,
        defaultEnabled: false,
        leaseMinutes: 30,
      },
    ],
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(sample, null, 2) + "\n", "utf8");
  return filePath;
}

export function loadGatewayConfig(filePath: string = getDefaultGatewayConfigPath()): Partial<GatewayConfig> {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw) as Partial<GatewayConfig>;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid gateway config JSON in ${filePath}`);
  }
  return parsed;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isLoopbackSocketAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const clean = addr.trim().toLowerCase();
  return clean === "127.0.0.1" || clean === "::1" || clean === "::ffff:127.0.0.1";
}

function extractHostWithoutPort(hostHeader: string | undefined): string {
  if (!hostHeader) return "";
  const normalized = hostHeader.trim().toLowerCase();
  if (normalized.startsWith("[")) {
    const idx = normalized.indexOf("]");
    return idx > 0 ? normalized.slice(1, idx) : "";
  }
  const idx = normalized.indexOf(":");
  return idx >= 0 ? normalized.slice(0, idx) : normalized;
}

function killWindowsProcessTree(pid: number): void {
  if (process.platform !== "win32" || !Number.isInteger(pid) || pid <= 0) return;
  try {
    const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    killer.unref();
  } catch {
    // ignore best-effort cleanup
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

class StdioUpstreamProxy {
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;
  private activeConnectTransport: StdioClientTransport | null = null;
  private connecting: Promise<Client> | null = null;
  private inFlight = 0;
  private disposed = false;
  private restartTimer: NodeJS.Timeout | null = null;
  public status: "idle" | "connected" | "restarting" | "degraded" = "idle";
  public restarts = 0;
  public consecutiveFailures = 0;
  public lastError: string | null = null;
  private readonly requestTimeoutMs: number;

  constructor(public readonly config: GatewayUpstreamConfig) {
    this.requestTimeoutMs = Math.min(Math.max(5000, config.requestTimeoutMs ?? 60000), 300000);
  }

  async ensureConnected(): Promise<Client> {
    if (this.client) return this.client;
    if (this.connecting) return this.connecting;

    this.disposed = false;
    this.connecting = (async () => {
      const mergedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (typeof v === "string") mergedEnv[k] = v;
      }
      if (this.config.env) {
        Object.assign(mergedEnv, this.config.env);
      }

      const transport = new StdioClientTransport({
        command: this.config.command,
        args: this.config.args ?? [],
        cwd: this.config.cwd,
        env: mergedEnv,
        stderr: "pipe",
      });
      this.activeConnectTransport = transport;

      const client = new Client(
        { name: `local-browser-gateway-${this.config.route}`, version: PACKAGE_VERSION },
        { capabilities: {} }
      );

      transport.onclose = () => {
        if (this.transport === transport) {
          this.client = null;
          this.transport = null;
          if (!this.disposed) {
            this.handleUnexpectedClose();
          }
        }
      };

      try {
        await withTimeout(client.connect(transport), Math.min(this.requestTimeoutMs, 30000), `Upstream /${this.config.route}/mcp connect`);
        if (this.disposed) {
          const pid = transport.pid ?? null;
          try {
            await transport.close();
          } catch {
            // ignore
          }
          if (pid && process.platform === "win32") {
            killWindowsProcessTree(pid);
          }
          throw new Error(`Upstream /${this.config.route}/mcp was disposed during connect`);
        }
        this.transport = transport;
        this.client = client;
        this.status = "connected";
        this.consecutiveFailures = 0;
        this.lastError = null;
        return client;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
        this.consecutiveFailures += 1;
        this.status = this.consecutiveFailures >= 5 ? "degraded" : "idle";
        try {
          await transport.close();
        } catch {
          // ignore
        }
        throw err;
      } finally {
        if (this.activeConnectTransport === transport) {
          this.activeConnectTransport = null;
        }
      }
    })();

    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  private handleUnexpectedClose(): void {
    this.consecutiveFailures += 1;
    this.restarts += 1;
    if (this.consecutiveFailures > 5) {
      this.status = "degraded";
      this.lastError = "Upstream crashed repeatedly (>5 times); paused automatic restarts.";
      return;
    }
    this.status = "restarting";
    const backoffMs = Math.min(10000, 1000 * Math.pow(2, this.consecutiveFailures - 1));
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.disposed) return;
      void this.ensureConnected().catch((err) => {
        this.lastError = err instanceof Error ? err.message : String(err);
      });
    }, backoffMs);
    this.restartTimer.unref?.();
  }

  private async runGuarded<T>(label: string, fn: (client: Client) => Promise<T>): Promise<T> {
    const client = await this.ensureConnected();
    this.inFlight += 1;
    try {
      return await withTimeout(fn(client), this.requestTimeoutMs, `Upstream /${this.config.route}/mcp ${label}`);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      if (this.lastError.includes("timed out") && this.inFlight <= 1) {
        // Tear down stuck stdio pipe only when no other concurrent calls are sharing it
        await this.dispose(false);
      }
      throw err;
    } finally {
      this.inFlight = Math.max(0, this.inFlight - 1);
    }
  }

  createProxyServer(): Server {
    const server = new Server(
      {
        name: this.config.name || `gateway-${this.config.route}`,
        version: PACKAGE_VERSION,
      },
      {
        capabilities: {
          tools: {},
          resources: {},
        },
        instructions: this.config.instructions,
      }
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => {
      return this.runGuarded("listTools", (client) => client.listTools());
    });

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      return this.runGuarded(`callTool(${request.params.name})`, (client) =>
        client.callTool({
          name: request.params.name,
          arguments: request.params.arguments,
        })
      );
    });

    server.setRequestHandler(ListResourcesRequestSchema, async () => {
      try {
        return await this.runGuarded("listResources", (client) => client.listResources());
      } catch {
        return { resources: [] };
      }
    });

    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      return this.runGuarded("readResource", (client) => client.readResource({ uri: request.params.uri }));
    });

    return server;
  }

  async restart(): Promise<void> {
    await this.dispose(false);
    this.consecutiveFailures = 0;
    this.lastError = null;
    await this.ensureConnected();
  }

  async dispose(markDisposed = true): Promise<void> {
    if (markDisposed) {
      this.disposed = true;
    }
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const transport = this.transport;
    const pendingTransport =
      this.activeConnectTransport && this.activeConnectTransport !== transport
        ? this.activeConnectTransport
        : null;
    const pid = transport?.pid ?? null;
    const pendingPid = pendingTransport?.pid ?? null;
    this.client = null;
    this.transport = null;
    this.activeConnectTransport = null;
    this.status = "idle";
    if (transport) {
      try {
        await transport.close();
      } catch {
        // ignore close errors
      }
    }
    if (pendingTransport) {
      try {
        await pendingTransport.close();
      } catch {
        // ignore close errors
      }
    }
    if (pid && process.platform === "win32") {
      killWindowsProcessTree(pid);
    }
    if (pendingPid && process.platform === "win32") {
      killWindowsProcessTree(pendingPid);
    }
  }
}

export interface GatewayHandle {
  server: http.Server;
  port: number;
  url: string;
  routes: string[];
  auth: HttpAuthController;
  adminToken: string;
  audit: AuditLedger;
  close: () => Promise<void>;
}

const DEFAULT_ROUTE_LABELS: Record<string, string> = {
  "/browser/mcp": "Real Local Browser (CDP)",
  "/agent/mcp": "Local Agent Bridge (Files + CLI)",
  "/desktop/mcp": "Omni Desktop Control (GUI + OCR)",
  "/gaussian/mcp": "Gaussian 16 Quantum Chem MCP",
};

export async function startMcpGateway(
  gatewayConfig: GatewayConfig,
  browserServerConfig?: Partial<ServerConfig>
): Promise<GatewayHandle> {
  if (gatewayConfig.auth.mode === "none" && !isLoopbackAddress(gatewayConfig.host)) {
    throw new Error(
      `Refusing to bind unauthenticated MCP gateway to non-loopback host "${gatewayConfig.host}". ` +
        `Use 127.0.0.1 with Cloudflare Tunnel / Tailscale Funnel, or enable auth (oauth / bearer / cloudflare-access).`
    );
  }

  const mountBrowser = gatewayConfig.mountBrowser !== false;
  const mountAgent = Boolean(gatewayConfig.mountAgent);
  const legacyRootAlias = Boolean(gatewayConfig.legacyRootAlias);
  const adminControlEnabled = gatewayConfig.adminControl !== false;
  const isEphemeralTestPort = gatewayConfig.port === 0;
  const effectivePidPath =
    !adminControlEnabled || gatewayConfig.pidFilePath === "none"
      ? null
      : gatewayConfig.pidFilePath
        ? gatewayConfig.pidFilePath
        : isEphemeralTestPort
          ? null
          : getDefaultGatewayPidPath();
  const effectiveAdminSecretPath =
    !adminControlEnabled || isEphemeralTestPort || !effectivePidPath || gatewayConfig.auth.oauthSecretPath === "memory"
      ? null
      : gatewayConfig.auth.oauthSecretPath || getDefaultOAuthSecretPath();
  const persistedAdminToken = effectiveAdminSecretPath ? loadPersistedAdminToken(effectiveAdminSecretPath) : null;
  const adminToken = persistedAdminToken ?? crypto.randomBytes(24).toString("base64url");
  if (effectiveAdminSecretPath && !persistedAdminToken) {
    try {
      savePersistedAdminToken(adminToken, effectiveAdminSecretPath);
    } catch {
      // Non-fatal: continue with in-memory adminToken
    }
  }
  const startedAtMs = Date.now();
  const startedAtIso = new Date(startedAtMs).toISOString();
  let killSwitchActive = false;

  const effectiveAuditPath =
    gatewayConfig.auditLogPath === "memory"
      ? null
      : gatewayConfig.auditLogPath
        ? gatewayConfig.auditLogPath
        : isEphemeralTestPort
          ? null
          : getDefaultAuditLogPath();
  const audit = new AuditLedger({ filePath: effectiveAuditPath });

  const auth = new HttpAuthController({
    ...gatewayConfig.auth,
    publicUrl: gatewayConfig.auth.publicUrl ?? gatewayConfig.publicUrl,
  });

  const browserManager = mountBrowser
    ? new LocalBrowserManager(
        createDefaultConfig({
          ...browserServerConfig,
          remoteHttp: true,
          stateless: true,
        })
      )
    : null;

  const notifier = new TaskNotifier(gatewayConfig.notifier ?? {});

  const agentBridge = mountAgent
    ? new LocalAgentBridgeManager({
        workspaceRoot: gatewayConfig.agentWorkspace || process.cwd(),
        workspaces: gatewayConfig.workspaces,
        activeWorkspaceId: gatewayConfig.activeWorkspaceId,
        maxConcurrentHeavy: gatewayConfig.maxConcurrentHeavy,
        toolAnnotationMode: gatewayConfig.toolAnnotationMode ?? "strict",
        notifier,
        browserManager,
        tasksStorePath:
          gatewayConfig.tasksStorePath === "memory"
            ? null
            : gatewayConfig.tasksStorePath
              ? gatewayConfig.tasksStorePath
              : isEphemeralTestPort
                ? null
                : undefined,
      })
    : null;

  const persistGatewaySettingsToConfig = (patch: Record<string, unknown>) => {
    if (!gatewayConfig.configPath) return;
    try {
      const existing = fs.existsSync(gatewayConfig.configPath)
        ? (JSON.parse(fs.readFileSync(gatewayConfig.configPath, "utf8")) as Record<string, unknown>)
        : {};
      Object.assign(existing, patch);
      writeFileAtomicSync(gatewayConfig.configPath, JSON.stringify(existing, null, 2) + "\n", 0o600);
    } catch {
      // best effort config sync
    }
  };

  const persistUpstreamsToGatewayConfig = () => {
    if (!gatewayConfig.configPath) return;
    persistGatewaySettingsToConfig({
      upstreams: [...upstreams.values()].map((u) => ({
        route: u.config.route,
        name: u.config.name,
        command: u.config.command,
        args: u.config.args ?? [],
        ...(u.config.cwd ? { cwd: u.config.cwd } : {}),
        ...(u.config.env && Object.keys(u.config.env).length > 0 ? { env: u.config.env } : {}),
        enabled: true,
        ...(u.config.defaultEnabled === false ? { defaultEnabled: false } : {}),
        ...(u.config.leaseMinutes ? { leaseMinutes: u.config.leaseMinutes } : {}),
      })),
    });
  };

  const persistWorkspacesToGatewayConfig = () => {
    if (!agentBridge || !gatewayConfig.configPath) return;
    persistGatewaySettingsToConfig({
      workspaces: agentBridge.listWorkspaces().map(({ id, label, path: wsPath, policy }) => ({
        id,
        label,
        path: wsPath,
        policy,
      })),
      activeWorkspaceId: agentBridge.activeWorkspaceId,
      agentWorkspace: agentBridge.workspaceRoot,
    });
  };

  const upstreams = new Map<string, StdioUpstreamProxy>();
  const routeStates = new Map<string, RouteRuntimeState>();

  if (mountBrowser) {
    routeStates.set("/browser/mcp", {
      route: "/browser/mcp",
      kind: "browser",
      label: DEFAULT_ROUTE_LABELS["/browser/mcp"],
      enabled: true,
      leaseExpiresAt: null,
      requestCount: 0,
      errorCount: 0,
      lastCallAt: null,
      lastLatencyMs: null,
    });
  }
  if (mountAgent) {
    routeStates.set("/agent/mcp", {
      route: "/agent/mcp",
      kind: "agent",
      label: DEFAULT_ROUTE_LABELS["/agent/mcp"],
      enabled: true,
      leaseExpiresAt: null,
      requestCount: 0,
      errorCount: 0,
      lastCallAt: null,
      lastLatencyMs: null,
    });
  }

  for (const item of gatewayConfig.upstreams ?? []) {
    if (item.enabled === false) continue;
    const slug = item.route.trim().toLowerCase();
    if (!ROUTE_SLUG_RE.test(slug)) {
      throw new Error(`Invalid gateway route slug "${item.route}". Must match ${ROUTE_SLUG_RE}.`);
    }
    if (slug === "browser" && mountBrowser) {
      throw new Error(`Route "browser" is reserved for built-in local-browser-mcp (set mountBrowser: false to override).`);
    }
    if (slug === "agent" && mountAgent) {
      throw new Error(`Route "agent" is reserved for built-in local-agent-bridge (set mountAgent: false to override).`);
    }
    const proxy = new StdioUpstreamProxy({ ...item, route: slug });
    upstreams.set(slug, proxy);
    const routePath = `/${slug}/mcp`;
    const initialEnabled = item.defaultEnabled !== false;
    routeStates.set(routePath, {
      route: routePath,
      kind: "upstream",
      label: item.name || DEFAULT_ROUTE_LABELS[routePath] || `Upstream MCP (${slug})`,
      enabled: initialEnabled,
      leaseExpiresAt: null,
      requestCount: 0,
      errorCount: 0,
      lastCallAt: null,
      lastLatencyMs: null,
      upstreamStatus: initialEnabled ? "idle" : "disabled",
      upstreamRestarts: 0,
      upstreamLastError: null,
    });
  }

  const toolProfiles = new Map<string, GatewayToolProfileConfig>();
  for (const rawProfile of gatewayConfig.toolProfiles ?? []) {
    if (rawProfile.enabled === false) continue;
    const profileId = String(rawProfile.id ?? "").trim().toLowerCase();
    if (!ROUTE_SLUG_RE.test(profileId)) {
      throw new Error(`Invalid tool profile id "${rawProfile.id}". Must match ${ROUTE_SLUG_RE}.`);
    }
    if (toolProfiles.has(profileId)) {
      throw new Error(`Duplicate tool profile id "${profileId}".`);
    }
    if ((profileId === "browser" && mountBrowser) || (profileId === "agent" && mountAgent) || upstreams.has(profileId)) {
      throw new Error(`Tool profile id "${profileId}" collides with an existing route slug.`);
    }
    const sources = (rawProfile.sources && rawProfile.sources.length > 0 ? rawProfile.sources : ["/agent/mcp"]).map(
      normalizeProfileSourceRoute
    );
    for (const sourceRoute of sources) {
      const known =
        (sourceRoute === "/agent/mcp" && mountAgent) ||
        (sourceRoute === "/browser/mcp" && mountBrowser) ||
        (sourceRoute.endsWith("/mcp") && upstreams.has(sourceRoute.slice(1, -4)));
      if (!known) {
        throw new Error(`Tool profile "${profileId}" references unknown source route "${sourceRoute}".`);
      }
    }
    toolProfiles.set(profileId, { ...rawProfile, id: profileId, sources });
    routeStates.set(`/${profileId}/mcp`, {
      route: `/${profileId}/mcp`,
      kind: "profile",
      label: rawProfile.label || `Tool Profile (${profileId})`,
      enabled: true,
      leaseExpiresAt: null,
      requestCount: 0,
      errorCount: 0,
      lastCallAt: null,
      lastLatencyMs: null,
    });
  }

  const exposedRoutes: string[] = [];
  if (mountBrowser) {
    if (legacyRootAlias) exposedRoutes.push("/mcp");
    exposedRoutes.push("/browser/mcp");
  }
  if (mountAgent) {
    exposedRoutes.push("/agent/mcp");
  }
  for (const slug of upstreams.keys()) {
    exposedRoutes.push(`/${slug}/mcp`);
  }
  for (const slug of toolProfiles.keys()) {
    exposedRoutes.push(`/${slug}/mcp`);
  }

  const isRouteActive = (routePath: string): boolean => {
    const st = routeStates.get(routePath);
    if (!st) return false;
    if (st.leaseExpiresAt !== null && Date.now() >= st.leaseExpiresAt) {
      st.enabled = false;
      st.leaseExpiresAt = null;
    }
    return st.enabled;
  };

  const snapshotRouteStates = (): RouteRuntimeState[] => {
    const out: RouteRuntimeState[] = [];
    for (const st of routeStates.values()) {
      isRouteActive(st.route);
      if (st.kind === "upstream") {
        const slug = st.route.slice(1, -4);
        const proxy = upstreams.get(slug);
        st.upstreamStatus = !st.enabled ? "disabled" : proxy?.status ?? "idle";
        st.upstreamRestarts = proxy?.restarts ?? 0;
        st.upstreamLastError = proxy?.lastError ?? null;
      }
      out.push({ ...st });
    }
    return out;
  };

  const hostCheckConfig = {
    host: gatewayConfig.host,
    httpAuth: { ...gatewayConfig.auth, publicUrl: gatewayConfig.auth.publicUrl ?? gatewayConfig.publicUrl },
  };

  const sendBaseJson = (res: http.ServerResponse, status: number, payload: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    });
    res.end(JSON.stringify(payload));
  };
  const sendJson = sendBaseJson;

  let closeGateway: () => Promise<void> = async () => {};

  const getExtensionCorsHeaders = (req: http.IncomingMessage): Record<string, string> => {
    const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
    if (!rawOrigin || /[\r\n\s]/.test(rawOrigin)) return {};
    if (!rawOrigin.startsWith("chrome-extension://") && !rawOrigin.startsWith("extension://")) return {};
    return {
      "access-control-allow-origin": rawOrigin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "Content-Type, X-Gateway-Admin-Token",
      "access-control-max-age": "600",
      vary: "Origin",
    };
  };

  const resolveInternalTarget = (rawRoute?: unknown) => {
    const route = typeof rawRoute === "string" && rawRoute.trim() ? rawRoute.trim() : "/agent/mcp";
    if (route === "/agent/mcp") {
      if (!mountAgent || !agentBridge) throw new Error("Agent bridge (/agent/mcp) is not mounted.");
      return {
        canonicalRoute: "/agent/mcp",
        createServer: () => createAgentBridgeMcpServer(agentBridge),
      };
    }
    if (route === "/browser/mcp" || route === "/mcp") {
      if (!mountBrowser || !browserManager) throw new Error("Browser route (/browser/mcp) is not mounted.");
      return {
        canonicalRoute: "/browser/mcp",
        createServer: () => createMcpServer(browserManager, { remoteHttp: true }),
      };
    }
    const slug = route.startsWith("/") && route.endsWith("/mcp") ? route.slice(1, -4) : route.replace(/^\/+/, "");
    const profile = toolProfiles.get(slug);
    if (profile) {
      return {
        canonicalRoute: `/${slug}/mcp`,
        createServer: () => createToolProfileMcpServer(slug, profile),
      };
    }
    const upstream = upstreams.get(slug);
    if (!upstream) {
      throw new Error(`Unknown MCP route "${route}"`);
    }
    return {
      canonicalRoute: `/${slug}/mcp`,
      createServer: () => upstream.createProxyServer(),
    };
  };

  const invokeInternalMcp = async <T>(
    rawRoute: unknown,
    fn: (client: Client, canonicalRoute: string) => Promise<T>
  ): Promise<{ canonicalRoute: string; data: T }> => {
    const target = resolveInternalTarget(rawRoute);
    if (killSwitchActive || !isRouteActive(target.canonicalRoute)) {
      throw new Error(`Route "${target.canonicalRoute}" is currently disabled.`);
    }
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = target.createServer();
    const client = new Client(
      { name: "local-browser-mcp-extension-bridge", version: PACKAGE_VERSION },
      { capabilities: {} }
    );
    try {
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
      const data = await fn(client, target.canonicalRoute);
      return { canonicalRoute: target.canonicalRoute, data };
    } finally {
      await Promise.allSettled([
        client.close(),
        server.close(),
        clientTransport.close(),
        serverTransport.close(),
      ]);
    }
  };

  const createToolProfileMcpServer = (profileId: string, profile: GatewayToolProfileConfig) => {
    const sources = (profile.sources && profile.sources.length > 0 ? profile.sources : ["/agent/mcp"]).map(
      normalizeProfileSourceRoute
    );
    const listSourceTools = async (sourceRoute: string): Promise<Tool[]> => {
      const { data } = await invokeInternalMcp(sourceRoute, (client) => client.listTools());
      return (data as { tools?: Tool[] }).tools ?? [];
    };
    const profileServer = new Server(
      { name: `local-browser-mcp-profile-${profileId}`, version: PACKAGE_VERSION },
      {
        capabilities: { tools: {} },
        ...(profile.instructions ? { instructions: profile.instructions } : {}),
      }
    );
    profileServer.setRequestHandler(ListToolsRequestSchema, async () => {
      const tools: Tool[] = [];
      const seen = new Set<string>();
      for (const sourceRoute of sources) {
        try {
          for (const tool of await listSourceTools(sourceRoute)) {
            if (!tool?.name || seen.has(tool.name) || !isToolAllowedByProfile(tool.name, profile)) continue;
            seen.add(tool.name);
            tools.push(tool);
          }
        } catch (err) {
          console.error(
            `[local-browser-mcp] Tool profile "/${profileId}/mcp" skipped source ${sourceRoute}: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
      return { tools };
    });
    profileServer.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
      const toolName = request.params.name;
      const args = request.params.arguments;
      if (!isToolAllowedByProfile(toolName, profile)) {
        return {
          isError: true,
          content: [{ type: "text", text: `Tool "${toolName}" is not exposed by profile "/${profileId}/mcp".` }],
        };
      }
      for (const sourceRoute of sources) {
        let hasTool = false;
        try {
          hasTool = (await listSourceTools(sourceRoute)).some((tool) => tool.name === toolName);
        } catch {
          hasTool = false;
        }
        if (!hasTool) continue;
        const { data } = await invokeInternalMcp(sourceRoute, (client) =>
          client.callTool({ name: toolName, arguments: args })
        );
        return data as CallToolResult;
      }
      return {
        isError: true,
        content: [
          { type: "text", text: `Tool "${toolName}" was not found in any source route of profile "/${profileId}/mcp".` },
        ],
      };
    });
    return profileServer;
  };

  const handleAdminRequest = async (req: http.IncomingMessage, res: http.ServerResponse, normalizedPath: string): Promise<void> => {
    // Hard fail-closed boundary: NEVER reachable over Tailscale Funnel / Cloudflare Tunnel / reverse proxies
    const hostOnly = extractHostWithoutPort(req.headers.host);
    const hasProxyHeader = FORWARDED_PROXY_HEADERS.some((h) => req.headers[h] !== undefined);
    if (!adminControlEnabled || !isLoopbackSocketAddress(req.socket?.remoteAddress) || !isLoopbackAddress(hostOnly) || hasProxyHeader) {
      sendBaseJson(res, 404, { error: "Not found" });
      return;
    }
    const extCors = getExtensionCorsHeaders(req);
    const sendJson = (targetRes: http.ServerResponse, status: number, payload: unknown, headers: Record<string, string> = {}) => {
      sendBaseJson(targetRes, status, payload, { ...extCors, ...headers });
    };
    if (req.method === "OPTIONS") {
      if (Object.keys(extCors).length === 0) {
        sendJson(res, 403, { error: "Forbidden preflight Origin" });
        return;
      }
      res.writeHead(204, { "cache-control": "no-store", ...extCors });
      res.end();
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method Not Allowed: /_admin/* accepts POST only" }, { Allow: "POST" });
      return;
    }
    const suppliedToken = String(req.headers["x-gateway-admin-token"] ?? "").trim();
    if (!suppliedToken || !timingSafeEqualStr(suppliedToken, adminToken)) {
      sendJson(res, 401, { error: "Invalid or missing X-Gateway-Admin-Token" });
      return;
    }

    let body: Record<string, unknown> = {};
    try {
      const parsed = await readJsonBody(req);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch (err) {
      const status = err instanceof HttpPayloadError ? err.status : 400;
      sendJson(res, status, { error: err instanceof Error ? err.message : "Invalid JSON" });
      return;
    }

    const startMs = Date.now();
    const recordAdmin = (detail: string, status = 200) => {
      audit.record({
        route: normalizedPath,
        method: "POST",
        status,
        durationMs: Date.now() - startMs,
        outcome: "admin",
        detail,
      });
    };

    if (normalizedPath === "/_admin/status") {
      const sessions = auth.listSessions();
      const tasks = agentBridge ? agentBridge.listTasks() : [];
      const activeTasks = tasks.filter((t) => t.status === "running").length;
      const queuedTasks = tasks.filter((t) => t.status === "queued").length;
      const addr = httpServer.address() as AddressInfo | null;
      sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        port: addr?.port ?? gatewayConfig.port,
        host: gatewayConfig.host,
        version: PACKAGE_VERSION,
        startedAt: startedAtIso,
        uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
        killSwitchActive,
        workspace: agentBridge?.workspaceRoot ?? gatewayConfig.agentWorkspace ?? null,
        activeWorkspaceId: agentBridge?.activeWorkspaceId ?? null,
        workspaces: agentBridge ? agentBridge.listWorkspaces() : [],
        maxConcurrentHeavy: agentBridge?.maxConcurrentHeavy ?? 2,
        toolAnnotationMode: agentBridge?.toolAnnotationMode ?? "strict",
        notifier: notifier.getConfig(),
        lastNotification: notifier.lastResult,
        publicUrl: gatewayConfig.publicUrl ?? gatewayConfig.auth.publicUrl ?? null,
        authMode: auth.mode,
        passcode: auth.mode === "oauth" ? auth.oauthPasscode : null,
        accessTokenTtlSec: auth.accessTokenTtlSec,
        refreshTokenTtlSec: auth.refreshTokenTtlSec,
        refreshGraceSec: auth.refreshGraceSec,
        routes: snapshotRouteStates(),
        sessionsCount: sessions.filter((s) => s.hasActiveAccessToken || s.hasActiveRefreshToken).length,
        totalClients: sessions.length,
        activeTasks,
        queuedTasks,
      });
      return;
    }

    if (normalizedPath === "/_admin/agent/settings") {
      if (!agentBridge) {
        sendJson(res, 400, { ok: false, error: "Agent bridge is not mounted." });
        return;
      }
      const mode = body.toolAnnotationMode === "trusted" ? "trusted" : "strict";
      agentBridge.setToolAnnotationMode(mode);
      persistGatewaySettingsToConfig({ toolAnnotationMode: mode });
      recordAdmin(`toolAnnotationMode=${mode}`);
      sendJson(res, 200, { ok: true, toolAnnotationMode: mode });
      return;
    }

    if (normalizedPath === "/_admin/notifier/update") {
      const updated = notifier.updateConfig({
        ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
        ...(typeof body.webhookUrl === "string" ? { webhookUrl: body.webhookUrl.trim() } : {}),
        ...(typeof body.webhookKind === "string"
          ? { webhookKind: body.webhookKind as "generic" | "feishu" | "dingtalk" | "wecom" | "telegram" | "serverchan" }
          : {}),
        ...(typeof body.telegramChatId === "string" ? { telegramChatId: body.telegramChatId.trim() } : {}),
        ...(typeof body.desktopToast === "boolean" ? { desktopToast: body.desktopToast } : {}),
      });
      persistGatewaySettingsToConfig({ notifier: updated });
      recordAdmin(`notifier updated enabled=${Boolean(updated.enabled)} kind=${updated.webhookKind ?? "generic"}`);
      sendJson(res, 200, { ok: true, notifier: updated });
      return;
    }

    if (normalizedPath === "/_admin/notifier/test") {
      const result = await notifier.sendTestNotification();
      recordAdmin(`notifier test ok=${result.ok}`);
      sendJson(res, 200, { ok: result.ok, result });
      return;
    }

    if (normalizedPath === "/_admin/workspaces/list") {
      if (!agentBridge) {
        sendJson(res, 400, { ok: false, error: "Agent bridge is not mounted." });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        activeWorkspaceId: agentBridge.activeWorkspaceId,
        workspaces: agentBridge.listWorkspaces(),
      });
      return;
    }

    if (normalizedPath === "/_admin/workspaces/switch") {
      if (!agentBridge) {
        sendJson(res, 400, { ok: false, error: "Agent bridge is not mounted." });
        return;
      }
      try {
        const id = typeof body.id === "string" ? body.id : "";
        const active = agentBridge.setActiveWorkspace(id);
        persistWorkspacesToGatewayConfig();
        recordAdmin(`switched workspace -> ${active.id}`);
        sendJson(res, 200, {
          ok: true,
          activeWorkspace: active,
          workspaces: agentBridge.listWorkspaces(),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (normalizedPath === "/_admin/workspaces/upsert") {
      if (!agentBridge) {
        sendJson(res, 400, { ok: false, error: "Agent bridge is not mounted." });
        return;
      }
      try {
        const ws = agentBridge.upsertWorkspace({
          id: String(body.id ?? ""),
          label: typeof body.label === "string" ? body.label : undefined,
          path: String(body.path ?? ""),
          policy:
            body.policy === "read-only" || body.policy === "code-edit" || body.policy === "full-cli"
              ? body.policy
              : "full-cli",
        });
        if (body.activate === true) {
          agentBridge.setActiveWorkspace(ws.id);
        }
        persistWorkspacesToGatewayConfig();
        recordAdmin(`upserted workspace ${ws.id} (${ws.policy})`);
        sendJson(res, 200, {
          ok: true,
          workspace: ws,
          activeWorkspaceId: agentBridge.activeWorkspaceId,
          workspaces: agentBridge.listWorkspaces(),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (normalizedPath === "/_admin/workspaces/remove") {
      if (!agentBridge) {
        sendJson(res, 400, { ok: false, error: "Agent bridge is not mounted." });
        return;
      }
      try {
        const resRem = agentBridge.removeWorkspace(String(body.id ?? ""));
        persistWorkspacesToGatewayConfig();
        recordAdmin(`removed workspace ${String(body.id ?? "")}`);
        sendJson(res, 200, {
          ok: true,
          ...resRem,
          workspaces: agentBridge.listWorkspaces(),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (normalizedPath === "/_admin/route/toggle") {
      const route = typeof body.route === "string" ? body.route.trim() : "";
      const st = routeStates.get(route);
      if (!st) {
        sendJson(res, 404, { ok: false, error: `Unknown route "${route}"` });
        return;
      }
      const enabled = typeof body.enabled === "boolean" ? body.enabled : !isRouteActive(route);
      st.enabled = enabled;
      if (enabled && typeof body.leaseMinutes === "number" && body.leaseMinutes > 0) {
        const clampedMin = Math.min(Math.max(1, body.leaseMinutes), 720);
        st.leaseExpiresAt = Date.now() + clampedMin * 60 * 1000;
      } else {
        st.leaseExpiresAt = null;
      }
      if (enabled) {
        killSwitchActive = false;
      }
      recordAdmin(`route=${route} enabled=${enabled} lease=${st.leaseExpiresAt ?? "none"}`);
      sendJson(res, 200, { ok: true, route: { ...st } });
      return;
    }

    if (normalizedPath === "/_admin/upstreams/list") {
      sendJson(res, 200, {
        ok: true,
        upstreams: [...upstreams.values()].map((u) => {
          const rPath = `/${u.config.route}/mcp`;
          const st = routeStates.get(rPath);
          return {
            route: u.config.route,
            path: rPath,
            name: u.config.name || `Upstream MCP (${u.config.route})`,
            command: u.config.command,
            args: u.config.args ?? [],
            cwd: u.config.cwd ?? null,
            enabled: st ? isRouteActive(rPath) : false,
            status: u.status,
            restarts: u.restarts,
            lastError: u.lastError,
          };
        }),
      });
      return;
    }

    if (normalizedPath === "/_admin/upstreams/upsert") {
      const slug = String(body.route ?? "").trim().toLowerCase();
      const command = String(body.command ?? "").trim();
      if (!ROUTE_SLUG_RE.test(slug)) {
        sendJson(res, 400, { ok: false, error: `Invalid route slug "${slug}". Must match ${ROUTE_SLUG_RE}.` });
        return;
      }
      if (slug === "browser" || slug === "agent" || slug === "mcp") {
        sendJson(res, 400, { ok: false, error: `Route "${slug}" is reserved for built-in routes.` });
        return;
      }
      if (!command) {
        sendJson(res, 400, { ok: false, error: "Upstream command is required." });
        return;
      }
      const args = Array.isArray(body.args)
        ? body.args.map((a) => String(a))
        : typeof body.args === "string" && body.args.trim()
          ? splitCommandArgs(body.args.trim())
          : [];
      const envObj: Record<string, string> = {};
      if (body.env && typeof body.env === "object" && !Array.isArray(body.env)) {
        for (const [k, v] of Object.entries(body.env as Record<string, unknown>)) {
          if (typeof v === "string") envObj[k] = v;
        }
      }
      const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : `Upstream MCP (${slug})`;
      const cwd = typeof body.cwd === "string" && body.cwd.trim() ? body.cwd.trim() : undefined;
      const defaultEnabled = body.defaultEnabled !== false;
      const leaseMinutes =
        typeof body.leaseMinutes === "number" && body.leaseMinutes > 0
          ? Math.min(Math.max(1, body.leaseMinutes), 720)
          : undefined;

      const existing = upstreams.get(slug);
      if (existing) {
        await existing.dispose(true);
      }

      const cfg: GatewayUpstreamConfig = {
        route: slug,
        name,
        command,
        args,
        ...(cwd ? { cwd } : {}),
        ...(Object.keys(envObj).length > 0 ? { env: envObj } : {}),
        enabled: true,
        defaultEnabled,
        ...(leaseMinutes ? { leaseMinutes } : {}),
      };
      const proxy = new StdioUpstreamProxy(cfg);
      upstreams.set(slug, proxy);
      const routePath = `/${slug}/mcp`;
      if (!exposedRoutes.includes(routePath)) {
        exposedRoutes.push(routePath);
      }
      routeStates.set(routePath, {
        route: routePath,
        kind: "upstream",
        label: name,
        enabled: defaultEnabled,
        leaseExpiresAt: defaultEnabled && leaseMinutes ? Date.now() + leaseMinutes * 60 * 1000 : null,
        requestCount: 0,
        errorCount: 0,
        lastCallAt: null,
        lastLatencyMs: null,
        upstreamStatus: defaultEnabled ? "idle" : "disabled",
        upstreamRestarts: 0,
        upstreamLastError: null,
      });
      persistUpstreamsToGatewayConfig();
      if (defaultEnabled) {
        void proxy.ensureConnected().catch(() => {});
      }
      recordAdmin(`upserted upstream /${slug}/mcp (${command})`);
      sendJson(res, 200, {
        ok: true,
        route: routePath,
        routes: snapshotRouteStates(),
      });
      return;
    }

    if (normalizedPath === "/_admin/upstreams/remove") {
      const raw = String(body.route ?? "").trim().toLowerCase();
      const slug = raw.startsWith("/") && raw.endsWith("/mcp") ? raw.slice(1, -4) : raw;
      const proxy = upstreams.get(slug);
      if (!proxy) {
        sendJson(res, 404, { ok: false, error: `Unknown upstream "${raw}"` });
        return;
      }
      await proxy.dispose(true);
      upstreams.delete(slug);
      const routePath = `/${slug}/mcp`;
      routeStates.delete(routePath);
      const idx = exposedRoutes.indexOf(routePath);
      if (idx >= 0) exposedRoutes.splice(idx, 1);
      persistUpstreamsToGatewayConfig();
      recordAdmin(`removed upstream ${routePath}`);
      sendJson(res, 200, { ok: true, removed: routePath, routes: snapshotRouteStates() });
      return;
    }

    if (normalizedPath === "/_admin/upstream/restart") {
      const route = typeof body.route === "string" ? body.route.trim() : "";
      const slug = route.startsWith("/") && route.endsWith("/mcp") ? route.slice(1, -4) : route;
      const proxy = upstreams.get(slug);
      if (!proxy) {
        sendJson(res, 404, { ok: false, error: `Unknown upstream "${route}"` });
        return;
      }
      try {
        await proxy.restart();
        recordAdmin(`restarted upstream=${slug}`);
        sendJson(res, 200, { ok: true, route: `/${slug}/mcp`, status: proxy.status });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        recordAdmin(`restart failed upstream=${slug}: ${msg}`, 500);
        sendJson(res, 500, { ok: false, error: msg });
      }
      return;
    }

    if (normalizedPath === "/_admin/auth/sessions") {
      sendJson(res, 200, { ok: true, sessions: auth.listSessions() });
      return;
    }

    if (normalizedPath === "/_admin/auth/revoke") {
      if (body.all === true) {
        const clearClients = Boolean(body.clearClients);
        const revoked = auth.revokeAllSessions({ clearClients });
        recordAdmin(`revoked all sessions clearClients=${clearClients}`);
        sendJson(res, 200, { ok: true, ...revoked });
        return;
      }
      const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
      if (!clientId) {
        sendJson(res, 400, { ok: false, error: "Provide clientId or all: true" });
        return;
      }
      const revoked = auth.revokeClient(clientId);
      recordAdmin(`revoked client=${clientId}`);
      sendJson(res, 200, { ok: true, clientId, ...revoked });
      return;
    }

    if (normalizedPath === "/_admin/auth/rotate-passcode") {
      const newPasscode = typeof body.newPasscode === "string" ? body.newPasscode.trim() : undefined;
      const revokeExisting = body.revokeExisting !== false;
      const clearClients = Boolean(body.clearClients);
      const rotated = auth.rotatePasscode(newPasscode, { revokeExisting, clearClients });
      recordAdmin(`rotated passcode revokeExisting=${revokeExisting}`);
      sendJson(res, 200, { ok: true, ...rotated });
      return;
    }

    if (normalizedPath === "/_admin/audit/recent") {
      const limit = typeof body.limit === "number" ? body.limit : 50;
      const route = typeof body.route === "string" ? body.route : undefined;
      const toolName = typeof body.toolName === "string" ? body.toolName : undefined;
      sendJson(res, 200, { ok: true, events: audit.getRecent({ limit, route, toolName }) });
      return;
    }

    if (normalizedPath === "/_admin/kill-switch") {
      const active = body.active !== false;
      killSwitchActive = active;
      let stoppedTasks = 0;
      let revoked = { revokedAccessTokens: 0, revokedRefreshTokens: 0, revokedClients: 0 };
      if (active) {
        for (const st of routeStates.values()) {
          st.enabled = false;
          st.leaseExpiresAt = null;
        }
        if (body.revokeSessions !== false) {
          revoked = auth.revokeAllSessions({ clearClients: false });
        }
        if (body.stopTasks !== false && agentBridge) {
          for (const task of agentBridge.listTasks()) {
            if (task.status === "running") {
              agentBridge.stopTask(task.taskId);
              stoppedTasks += 1;
            }
          }
        }
      }
      recordAdmin(`killSwitch=${active} stoppedTasks=${stoppedTasks} revokedAT=${revoked.revokedAccessTokens}`);
      sendJson(res, 200, {
        ok: true,
        killSwitchActive,
        stoppedTasks,
        revoked,
        routes: snapshotRouteStates(),
      });
      return;
    }

    if (normalizedPath === "/_admin/agent/tools") {
      try {
        const { canonicalRoute, data } = await invokeInternalMcp(body.route, async (client) => {
          return await client.listTools();
        });
        recordAdmin(`listed tools on ${canonicalRoute} (${data.tools.length})`);
        sendJson(res, 200, { ok: true, route: canonicalRoute, tools: data.tools });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (normalizedPath === "/_admin/agent/call") {
      const toolName = typeof body.name === "string" ? body.name.trim() : "";
      if (!toolName) {
        sendJson(res, 400, { ok: false, error: "Tool 'name' is required." });
        return;
      }
      const toolArgs =
        body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments)
          ? (body.arguments as Record<string, unknown>)
          : {};
      const callStartMs = Date.now();
      try {
        const { canonicalRoute, data } = await invokeInternalMcp(body.route, async (client) => {
          return await client.callTool({ name: toolName, arguments: toolArgs });
        });
        const isError = Boolean(data.isError);
        const rState = routeStates.get(canonicalRoute);
        if (rState) {
          rState.requestCount += 1;
          rState.lastCallAt = Date.now();
          rState.lastLatencyMs = Date.now() - callStartMs;
          if (isError) rState.errorCount += 1;
        }
        audit.record({
          route: canonicalRoute,
          method: "EXTENSION",
          rpcMethod: "tools/call",
          toolName,
          clientId: "browser-extension",
          status: isError ? 400 : 200,
          durationMs: Date.now() - callStartMs,
          outcome: isError ? "error" : "ok",
        });
        sendJson(res, 200, {
          ok: !isError,
          route: canonicalRoute,
          toolName,
          isError,
          content: data.content ?? [],
          ...(data.structuredContent ? { structuredContent: data.structuredContent } : {}),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        audit.record({
          route: typeof body.route === "string" && body.route.trim() ? body.route.trim() : "/agent/mcp",
          method: "EXTENSION",
          rpcMethod: "tools/call",
          toolName,
          clientId: "browser-extension",
          status: 400,
          durationMs: Date.now() - callStartMs,
          outcome: "error",
          detail: msg,
        });
        sendJson(res, 400, { ok: false, error: msg });
      }
      return;
    }

    if (normalizedPath === "/_admin/shutdown") {
      recordAdmin("graceful shutdown requested");
      sendJson(res, 200, { ok: true, shuttingDown: true, pid: process.pid });
      setTimeout(() => {
        void closeGateway();
      }, 40).unref?.();
      return;
    }

    sendJson(res, 404, { ok: false, error: `Unknown admin endpoint "${normalizedPath}"` });
  };

  const httpServer = http.createServer(async (req, res) => {
    const reqStartMs = Date.now();
    try {
      let url: URL;
      try {
        url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
      } catch {
        sendJson(res, 400, { error: "Malformed request URL" });
        return;
      }

      const normalizedPath = url.pathname.replace(/\/+$/, "") || "/";

      // Loopback-only control plane API (evaluated before general Host/Origin checks with stricter rules)
      if (normalizedPath.startsWith("/_admin/")) {
        await handleAdminRequest(req, res, normalizedPath);
        return;
      }

      if (!isHostAllowedForHttp(req.headers.host, hostCheckConfig)) {
        sendJson(res, 403, { error: "Forbidden Host header" });
        return;
      }
      if (!isOriginAllowedForHttp(req, hostCheckConfig)) {
        sendJson(res, 403, { error: "Forbidden Origin header" });
        return;
      }

      if (normalizedPath === "/health" && req.method === "GET") {
        sendJson(res, 200, {
          status: "ok",
          version: PACKAGE_VERSION,
          mode: "gateway-stateless",
          authMode: auth.mode,
          uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
          killSwitchActive,
          routes: exposedRoutes,
          activeRoutes: snapshotRouteStates()
            .filter((r) => r.enabled)
            .map((r) => r.route),
        });
        return;
      }

      if (await auth.handleAuthRequest(req, res, url)) {
        audit.record({
          route: normalizedPath,
          method: req.method ?? "?",
          status: res.statusCode,
          durationMs: Date.now() - reqStartMs,
          outcome: res.statusCode >= 400 ? "denied" : "ok",
        });
        return;
      }

      // Authenticated route discovery endpoint
      if (normalizedPath === "/gateway/routes" && req.method === "GET") {
        const verification = await auth.verifyRequest(req);
        if (!verification.authorized) {
          auth.sendUnauthorized(req, res, verification.reason);
          return;
        }
        const issuer = auth.resolveIssuer(req);
        const states = snapshotRouteStates();
        sendJson(res, 200, {
          routes: states
            .filter((r) => r.enabled)
            .map((r) => ({ path: r.route, label: r.label, url: `${issuer}${r.route}` })),
        });
        return;
      }

      // Match /mcp (legacy alias to /browser/mcp), /browser/mcp, /agent/mcp, /<profile>/mcp, or /<slug>/mcp
      let targetKind: "browser" | "agent" | "upstream" | "profile" | null = null;
      let canonicalRoute = normalizedPath;
      let upstreamProxy: StdioUpstreamProxy | undefined;

      if (mountBrowser && (normalizedPath === "/mcp" || normalizedPath === "/browser/mcp")) {
        targetKind = "browser";
        canonicalRoute = "/browser/mcp";
      } else if (mountAgent && normalizedPath === "/agent/mcp") {
        targetKind = "agent";
        canonicalRoute = "/agent/mcp";
      } else if (normalizedPath.endsWith("/mcp")) {
        const parts = normalizedPath.split("/").filter(Boolean);
        if (parts.length === 2 && parts[1] === "mcp") {
          if (toolProfiles.has(parts[0])) {
            targetKind = "profile";
            canonicalRoute = `/${parts[0]}/mcp`;
          } else {
            upstreamProxy = upstreams.get(parts[0]);
            if (upstreamProxy) {
              targetKind = "upstream";
              canonicalRoute = `/${parts[0]}/mcp`;
            }
          }
        }
      }

      if (!targetKind) {
        sendJson(res, 404, { error: "Unknown MCP route", availableRoutes: exposedRoutes });
        return;
      }

      const verification = await auth.verifyRequest(req);
      if (!verification.authorized) {
        auth.sendUnauthorized(req, res, verification.reason);
        audit.record({
          route: canonicalRoute,
          method: req.method ?? "?",
          status: 401,
          durationMs: Date.now() - reqStartMs,
          outcome: "denied",
          detail: verification.reason,
        });
        return;
      }

      // Per-route runtime ACL / Kill Switch / Timed Lease enforcement
      if (killSwitchActive || !isRouteActive(canonicalRoute)) {
        sendJson(res, 503, {
          error: killSwitchActive ? "gateway_kill_switch_active" : "route_disabled",
          route: canonicalRoute,
          message: killSwitchActive
            ? "Gateway emergency kill switch is active. Re-enable routes from the local Sidecar control plane."
            : `Route "${canonicalRoute}" is currently disabled or its timed lease has expired.`,
        });
        audit.record({
          route: canonicalRoute,
          method: req.method ?? "?",
          clientId: verification.subject,
          status: 503,
          durationMs: Date.now() - reqStartMs,
          outcome: "route_disabled",
        });
        return;
      }

      if (req.method === "GET") {
        sendJson(res, 405, { error: "Method Not Allowed: stateless MCP gateway accepts POST" }, { Allow: "POST" });
        return;
      }

      if (req.method === "DELETE") {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" });
        res.end();
        return;
      }

      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        const status = err instanceof HttpPayloadError ? err.status : 400;
        sendJson(res, status, { error: err instanceof Error ? err.message : "Invalid request body" });
        return;
      }

      const rpcMeta = extractRpcAuditMeta(body);
      const rState = routeStates.get(canonicalRoute);
      if (rState) {
        rState.requestCount += 1;
        rState.lastCallAt = Date.now();
      }

      res.once("finish", () => {
        const dur = Date.now() - reqStartMs;
        if (rState) {
          rState.lastLatencyMs = dur;
          if (res.statusCode >= 400) rState.errorCount += 1;
        }
        audit.record({
          route: canonicalRoute,
          method: "POST",
          rpcMethod: rpcMeta.rpcMethod,
          toolName: rpcMeta.toolName,
          clientId: verification.subject,
          status: res.statusCode,
          durationMs: dur,
          outcome: res.statusCode >= 400 ? "error" : "ok",
        });
      });

      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

      if (targetKind === "browser" && browserManager) {
        const server = createMcpServer(browserManager, { remoteHttp: true });
        res.on("close", () => {
          transport.close().catch(() => {});
          server.close().catch(() => {});
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      if (targetKind === "agent" && agentBridge) {
        const server = createAgentBridgeMcpServer(agentBridge);
        res.on("close", () => {
          transport.close().catch(() => {});
          server.close().catch(() => {});
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      if (targetKind === "profile") {
        const profileId = canonicalRoute.slice(1, -4);
        const profile = toolProfiles.get(profileId);
        if (profile) {
          const profileServer = createToolProfileMcpServer(profileId, profile);
          res.on("close", () => {
            transport.close().catch(() => {});
            profileServer.close().catch(() => {});
          });
          await profileServer.connect(transport);
          await transport.handleRequest(req, res, body);
          return;
        }
      }

      if (targetKind === "upstream" && upstreamProxy) {
        const proxyServer = upstreamProxy.createProxyServer();
        res.on("close", () => {
          transport.close().catch(() => {});
          proxyServer.close().catch(() => {});
        });
        await proxyServer.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : "Internal gateway error" });
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(gatewayConfig.port, gatewayConfig.host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const addr = httpServer.address() as AddressInfo;
  const listenPort = addr?.port ?? gatewayConfig.port;
  const baseUrl = `http://${gatewayConfig.host}:${listenPort}`;

  if (effectivePidPath) {
    const pidRec: GatewayPidRecord = {
      pid: process.pid,
      port: listenPort,
      host: gatewayConfig.host,
      version: PACKAGE_VERSION,
      startedAt: startedAtIso,
      workspace: agentBridge?.workspaceRoot ?? gatewayConfig.agentWorkspace,
      publicUrl: gatewayConfig.publicUrl ?? gatewayConfig.auth.publicUrl,
      adminToken,
    };
    try {
      writeFileAtomicSync(effectivePidPath, JSON.stringify(pidRec, null, 2) + "\n", 0o600);
    } catch {
      // best effort
    }
  }

  // Pre-warm enabled stdio upstreams in the background so first remote MCP handshake never hits cold-start timeout
  for (const [slug, proxy] of upstreams.entries()) {
    if (!isRouteActive(`/${slug}/mcp`)) continue;
    void proxy.ensureConnected().then(
      () => console.error(`[local-browser-mcp] Pre-warmed upstream /${slug}/mcp`),
      (err) => console.error(`[local-browser-mcp] Upstream /${slug}/mcp pre-warm deferred: ${err instanceof Error ? err.message : String(err)}`)
    );
  }

  console.error(
    `[local-browser-mcp] Multi-MCP Gateway v${PACKAGE_VERSION} (auth=${auth.mode}) listening on ${baseUrl}`
  );
  console.error(`[local-browser-mcp] Mounted routes: ${exposedRoutes.join(", ")}`);
  if (auth.mode === "oauth") {
    console.error(`[local-browser-mcp] OAuth 2.1 metadata: ${gatewayConfig.publicUrl || baseUrl}/.well-known/oauth-authorization-server`);
    console.error(`[local-browser-mcp] OAuth local consent passcode: ${auth.oauthPasscode}`);
  } else if (auth.mode === "bearer") {
    console.error(`[local-browser-mcp] Bearer token: ${auth.bearerToken}`);
  }

  let closed = false;
  closeGateway = async () => {
    if (closed) return;
    closed = true;
    browserManager?.dispose();
    agentBridge?.dispose();
    await Promise.allSettled([...upstreams.values()].map((u) => u.dispose(true)));
    await audit.flush();
    if (effectivePidPath) {
      try {
        const current = readGatewayPidRecord(effectivePidPath);
        if (!current || current.pid === process.pid) {
          fs.unlinkSync(effectivePidPath);
        }
      } catch {
        // ignore
      }
    }
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  };

  const shutdown = () => {
    void closeGateway();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return {
    server: httpServer,
    port: listenPort,
    url: baseUrl,
    routes: exposedRoutes,
    auth,
    adminToken,
    audit,
    close: closeGateway,
  };
}

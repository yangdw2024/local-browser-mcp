import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createAgentBridgeMcpServer, LocalAgentBridgeManager } from "./agent-bridge.js";
import { LocalBrowserManager } from "./cdp-client.js";
import { createDefaultConfig, createMcpServer, PACKAGE_VERSION } from "./mcp-server.js";
import { HttpAuthController, isLoopbackAddress } from "./oauth.js";
import {
  HttpPayloadError,
  isHostAllowedForHttp,
  isOriginAllowedForHttp,
  readJsonBody,
} from "./transports.js";
import type { GatewayConfig, GatewayUpstreamConfig, ServerConfig } from "./types.js";

const ROUTE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export function getDefaultGatewayConfigPath(): string {
  return path.join(os.homedir(), ".local-browser-mcp", "gateway.json");
}

export function initSampleGatewayConfig(filePath: string = getDefaultGatewayConfigPath()): string {
  const sample = {
    port: 8765,
    host: "127.0.0.1",
    publicUrl: "",
    mountBrowser: true,
    mountAgent: false,
    agentWorkspace: ".",
    auth: {
      mode: "oauth",
    },
    upstreams: [
      {
        route: "desktop",
        name: "Local Desktop MCP (example — disabled until enabled: true)",
        command: "npx",
        args: ["-y", "your-desktop-mcp-package"],
        enabled: false,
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

class StdioUpstreamProxy {
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;
  private connecting: Promise<Client> | null = null;

  constructor(public readonly config: GatewayUpstreamConfig) {}

  async ensureConnected(): Promise<Client> {
    if (this.client) return this.client;
    if (this.connecting) return this.connecting;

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

      const client = new Client(
        { name: `local-browser-gateway-${this.config.route}`, version: PACKAGE_VERSION },
        { capabilities: {} }
      );

      transport.onclose = () => {
        if (this.transport === transport) {
          this.client = null;
          this.transport = null;
        }
      };

      await client.connect(transport);
      this.transport = transport;
      this.client = client;
      return client;
    })();

    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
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
      const client = await this.ensureConnected();
      return client.listTools();
    });

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const client = await this.ensureConnected();
      return client.callTool({
        name: request.params.name,
        arguments: request.params.arguments,
      });
    });

    server.setRequestHandler(ListResourcesRequestSchema, async () => {
      const client = await this.ensureConnected();
      try {
        return await client.listResources();
      } catch {
        return { resources: [] };
      }
    });

    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      const client = await this.ensureConnected();
      return client.readResource({ uri: request.params.uri });
    });

    return server;
  }

  async dispose(): Promise<void> {
    const transport = this.transport;
    this.client = null;
    this.transport = null;
    if (transport) {
      try {
        await transport.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

export interface GatewayHandle {
  server: http.Server;
  port: number;
  url: string;
  routes: string[];
  auth: HttpAuthController;
  close: () => Promise<void>;
}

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

  const agentBridge = mountAgent
    ? new LocalAgentBridgeManager({
        workspaceRoot: gatewayConfig.agentWorkspace || process.cwd(),
      })
    : null;

  const upstreams = new Map<string, StdioUpstreamProxy>();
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
    upstreams.set(slug, new StdioUpstreamProxy({ ...item, route: slug }));
  }

  const exposedRoutes: string[] = [];
  if (mountBrowser) {
    exposedRoutes.push("/mcp", "/browser/mcp");
  }
  if (mountAgent) {
    exposedRoutes.push("/agent/mcp");
  }
  for (const slug of upstreams.keys()) {
    exposedRoutes.push(`/${slug}/mcp`);
  }

  const hostCheckConfig = { host: gatewayConfig.host, httpAuth: { ...gatewayConfig.auth, publicUrl: gatewayConfig.auth.publicUrl ?? gatewayConfig.publicUrl } };
  const accessLogPath = path.join(os.homedir(), ".local-browser-mcp", "gateway-access.log");

  const httpServer = http.createServer(async (req, res) => {
    const reqStartMs = Date.now();
    const rawPath = (req.url ?? "/").split("?")[0];
    res.on("finish", () => {
      try {
        const line = `${new Date().toISOString()} ${req.method ?? "?"} ${rawPath} -> ${res.statusCode} (${Date.now() - reqStartMs}ms) host=${req.headers.host ?? "-"} ua=${String(req.headers["user-agent"] ?? "-").slice(0, 60)}\n`;
        fs.mkdirSync(path.dirname(accessLogPath), { recursive: true });
        fs.appendFileSync(accessLogPath, line, "utf8");
      } catch {
        // never fail requests on diagnostic log write
      }
    });
    try {
      if (!isHostAllowedForHttp(req.headers.host, hostCheckConfig)) {
        res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Forbidden Host header" }));
        return;
      }
      if (!isOriginAllowedForHttp(req, hostCheckConfig)) {
        res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Forbidden Origin header" }));
        return;
      }
      let url: URL;
      try {
        url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
      } catch {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Malformed request URL" }));
        return;
      }

      if (url.pathname === "/health" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            status: "ok",
            mode: "gateway-stateless",
            authMode: auth.mode,
            routes: exposedRoutes,
          })
        );
        return;
      }

      if (await auth.handleAuthRequest(req, res, url)) {
        return;
      }

      const normalizedPath = url.pathname.replace(/\/+$/, "") || "/";

      // Authenticated route discovery endpoint
      if (normalizedPath === "/gateway/routes" && req.method === "GET") {
        const verification = await auth.verifyRequest(req);
        if (!verification.authorized) {
          auth.sendUnauthorized(req, res, verification.reason);
          return;
        }
        const issuer = auth.resolveIssuer(req);
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            routes: exposedRoutes.map((r) => ({ path: r, url: `${issuer}${r}` })),
          })
        );
        return;
      }

      // Match /mcp, /browser/mcp, /agent/mcp, or /<slug>/mcp
      let targetKind: "browser" | "agent" | "upstream" | null = null;
      let upstreamProxy: StdioUpstreamProxy | undefined;

      if (mountBrowser && (normalizedPath === "/mcp" || normalizedPath === "/browser/mcp")) {
        targetKind = "browser";
      } else if (mountAgent && normalizedPath === "/agent/mcp") {
        targetKind = "agent";
      } else if (normalizedPath.endsWith("/mcp")) {
        const parts = normalizedPath.split("/").filter(Boolean);
        if (parts.length === 2 && parts[1] === "mcp") {
          upstreamProxy = upstreams.get(parts[0]);
          if (upstreamProxy) {
            targetKind = "upstream";
          }
        }
      }

      if (!targetKind) {
        res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Unknown MCP route", availableRoutes: exposedRoutes }));
        return;
      }

      const verification = await auth.verifyRequest(req);
      if (!verification.authorized) {
        auth.sendUnauthorized(req, res, verification.reason);
        return;
      }

      if (req.method === "GET") {
        res.writeHead(405, { Allow: "POST", "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Method Not Allowed: stateless MCP gateway accepts POST" }));
        return;
      }

      if (req.method === "DELETE") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true }));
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
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Invalid request body" }));
        return;
      }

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
        res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Internal gateway error" }));
      }
    }
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(gatewayConfig.port, gatewayConfig.host, () => resolve());
  });

  // Pre-warm configured stdio upstreams in the background so first remote MCP handshake never hits cold-start timeout
  for (const [slug, proxy] of upstreams.entries()) {
    void proxy.ensureConnected().then(
      () => console.error(`[local-browser-mcp] Pre-warmed upstream /${slug}/mcp`),
      (err) => console.error(`[local-browser-mcp] Upstream /${slug}/mcp pre-warm deferred: ${err instanceof Error ? err.message : String(err)}`)
    );
  }

  const addr = httpServer.address() as AddressInfo;
  const listenPort = addr?.port ?? gatewayConfig.port;
  const baseUrl = `http://${gatewayConfig.host}:${listenPort}`;

  console.error(
    `[local-browser-mcp] Multi-MCP Gateway (auth=${auth.mode}) listening on ${baseUrl}`
  );
  console.error(`[local-browser-mcp] Mounted routes: ${exposedRoutes.join(", ")}`);
  if (auth.mode === "oauth") {
    console.error(`[local-browser-mcp] OAuth 2.1 metadata: ${gatewayConfig.publicUrl || baseUrl}/.well-known/oauth-authorization-server`);
    console.error(`[local-browser-mcp] OAuth local consent passcode: ${auth.oauthPasscode}`);
  } else if (auth.mode === "bearer") {
    console.error(`[local-browser-mcp] Bearer token: ${auth.bearerToken}`);
  }

  const close = async () => {
    browserManager?.dispose();
    agentBridge?.dispose();
    await Promise.allSettled([...upstreams.values()].map((u) => u.dispose()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  };

  const shutdown = () => {
    void close();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return {
    server: httpServer,
    port: listenPort,
    url: baseUrl,
    routes: exposedRoutes,
    auth,
    close,
  };
}

import http from "node:http";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { LocalBrowserManager } from "./cdp-client.js";
import { createMcpServer } from "./mcp-server.js";
import { HttpAuthController, isLoopbackAddress } from "./oauth.js";
import type { ServerConfig } from "./types.js";

export interface HttpServerHandle {
  server: http.Server;
  port: number;
  url: string;
  mcpUrl: string;
  stateless: boolean;
  auth: HttpAuthController;
  manager: LocalBrowserManager;
  close: () => Promise<void>;
}

export async function runStdioServer(config: ServerConfig): Promise<void> {
  const manager = new LocalBrowserManager({ ...config, remoteHttp: false });
  const server = createMcpServer(manager, { remoteHttp: false });
  const transport = new StdioServerTransport();

  const cleanup = () => {
    manager.dispose();
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);

  await server.connect(transport);
  console.error(
    `[local-browser-mcp] stdio server ready (CDP: ${config.cdpUrl}, autoLaunch: ${config.autoLaunch})`
  );
}

const MAX_HTTP_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB

export class HttpPayloadError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MANAGED_TUNNEL_HOST_PATTERNS: RegExp[] = [
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/,
  /^[a-z0-9](?:[a-z0-9.-]{0,126}[a-z0-9])?\.ts\.net$/,
];

export function isHostAllowedForHttp(
  hostHeader: string | undefined,
  config: Pick<ServerConfig, "host" | "httpAuth">
): boolean {
  if (!hostHeader) return false;
  const normalized = hostHeader.trim().toLowerCase();
  if (!normalized) return false;
  let hostName: string;
  let portPart = "";
  if (normalized.startsWith("[")) {
    const closeIdx = normalized.indexOf("]");
    if (closeIdx === -1) return false;
    hostName = normalized.slice(1, closeIdx);
    const rest = normalized.slice(closeIdx + 1);
    if (rest) {
      if (!rest.startsWith(":")) return false;
      portPart = rest.slice(1);
      if (!portPart) return false;
    }
  } else {
    if ((normalized.match(/:/g) || []).length > 1) {
      if (normalized !== "::1") return false;
      hostName = "::1";
    } else if (normalized.includes(":")) {
      const [h, p] = normalized.split(":");
      if (!p) return false;
      hostName = h;
      portPart = p;
    } else {
      hostName = normalized;
    }
  }
  if (portPart && (!/^\d{1,5}$/.test(portPart) || Number(portPart) < 1 || Number(portPart) > 65535)) {
    return false;
  }
  if (isLoopbackAddress(hostName) || hostName === config.host.toLowerCase()) {
    return true;
  }
  if (config.httpAuth?.publicUrl) {
    try {
      const pub = new URL(config.httpAuth.publicUrl);
      if (pub.host.toLowerCase() === normalized || pub.hostname.toLowerCase() === hostName) {
        return true;
      }
    } catch {
      return false;
    }
  }
  // Allow managed HTTPS tunnel domains (Cloudflare Quick Tunnel / Tailscale Funnel)
  // when remote auth (OAuth 2.1 or Cloudflare Access JWT) is active.
  const authMode = config.httpAuth?.mode;
  if (
    (authMode === "oauth" || authMode === "cloudflare-access") &&
    MANAGED_TUNNEL_HOST_PATTERNS.some((re) => re.test(hostName))
  ) {
    return true;
  }
  return false;
}

export function isOriginAllowedForHttp(
  req: http.IncomingMessage,
  config: Pick<ServerConfig, "httpAuth">
): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (origin.startsWith("file://")) return false;
  if (origin.startsWith("dsh-app://")) return true;
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }
  if (config.httpAuth?.publicUrl) {
    try {
      if (new URL(config.httpAuth.publicUrl).origin.toLowerCase() === originUrl.origin.toLowerCase()) {
        return true;
      }
    } catch {
      // ignore invalid publicUrl
    }
  }
  const reqHost = String(req.headers.host || "").trim().toLowerCase();
  return Boolean(reqHost) && originUrl.host.toLowerCase() === reqHost;
}

export async function startHttpServer(config: ServerConfig): Promise<HttpServerHandle> {
  const authCfg = config.httpAuth ?? { mode: "bearer" as const };
  if (authCfg.mode === "none" && !isLoopbackAddress(config.host)) {
    throw new Error(
      `Refusing to bind unauthenticated HTTP MCP server to non-loopback host "${config.host}". ` +
        `Bind to 127.0.0.1 (and expose via Cloudflare Tunnel / Tailscale Funnel) or enable --auth oauth|bearer|cloudflare-access.`
    );
  }

  const stateless = Boolean(config.stateless);
  const remoteHttp = config.remoteHttp ?? true;
  // Singleton CDP manager shared across all stateless/stateful HTTP requests
  const manager = new LocalBrowserManager({ ...config, remoteHttp });
  const auth = new HttpAuthController(authCfg);
  const transports = new Map<string, StreamableHTTPServerTransport>();

  const httpServer = http.createServer(async (req, res) => {
    if (!isHostAllowedForHttp(req.headers.host, config)) {
      res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Forbidden Host header" }));
      return;
    }
    if (!isOriginAllowedForHttp(req, config)) {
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

    // Health check endpoint (no sensitive state leaked)
    if (url.pathname === "/health" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          status: "ok",
          mode: stateless ? "stateless" : "stateful",
          authMode: auth.mode,
          cdpUrl: config.cdpUrl,
          sessions: stateless ? 0 : transports.size,
        })
      );
      return;
    }

    // OAuth 2.1 discovery / registration / authorization / token endpoints
    if (await auth.handleAuthRequest(req, res, url)) {
      return;
    }

    const normalizedPath = url.pathname.replace(/\/+$/, "") || "/";
    if (normalizedPath !== "/mcp") {
      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Not found. MCP endpoint is /mcp" }));
      return;
    }

    // Enforce authentication on /mcp
    const verification = await auth.verifyRequest(req);
    if (!verification.authorized) {
      auth.sendUnauthorized(req, res, verification.reason);
      return;
    }

    if (stateless) {
      // Gemini Developer Mode expects 405 on GET /mcp in stateless request-response mode
      if (req.method === "GET") {
        res.writeHead(405, { Allow: "POST", "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Method Not Allowed: stateless MCP server accepts POST /mcp" }));
        return;
      }

      if (req.method === "DELETE") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (req.method === "POST") {
        let body: unknown;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          const status = err instanceof HttpPayloadError ? err.status : 400;
          res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Invalid request body" }));
          return;
        }
        const server = createMcpServer(manager, { remoteHttp });
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        res.on("close", () => {
          transport.close().catch(() => {});
          server.close().catch(() => {});
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      res.writeHead(405, { Allow: "POST" });
      res.end();
      return;
    }

    // Stateful Streamable HTTP mode
    const sessionId = req.headers["mcp-session-id"] as string | undefined;

    if (req.method === "POST") {
      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        const status = err instanceof HttpPayloadError ? err.status : 400;
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Invalid request body" }));
        return;
      }
      let transport = sessionId ? transports.get(sessionId) : undefined;

      if (!transport && isInitializeRequest(body)) {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => {
            transports.set(sid, transport!);
          },
        });
        transport.onclose = () => {
          if (transport?.sessionId) {
            transports.delete(transport.sessionId);
          }
        };
        const server = createMcpServer(manager, { remoteHttp });
        await server.connect(transport);
      }

      if (!transport) {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32000, message: "Bad Request: No valid MCP session" },
            id: null,
          })
        );
        return;
      }

      await transport.handleRequest(req, res, body);
      return;
    }

    if (req.method === "GET" || req.method === "DELETE") {
      const transport = sessionId ? transports.get(sessionId) : undefined;
      if (!transport) {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Missing or unknown mcp-session-id" }));
        return;
      }
      await transport.handleRequest(req, res);
      return;
    }

    res.writeHead(405);
    res.end();
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(config.port, config.host, () => resolve());
  });

  const addr = httpServer.address() as AddressInfo;
  const listenPort = addr?.port ?? config.port;
  const baseUrl = `http://${config.host}:${listenPort}`;
  const mcpUrl = `${baseUrl}/mcp`;

  console.error(
    `[local-browser-mcp] Streamable HTTP MCP (${stateless ? "stateless" : "stateful"}, auth=${auth.mode}) listening on ${mcpUrl} (CDP: ${config.cdpUrl})`
  );
  if (auth.mode === "oauth") {
    console.error(`[local-browser-mcp] OAuth 2.1 metadata: ${authCfg.publicUrl || baseUrl}/.well-known/oauth-authorization-server`);
    console.error(`[local-browser-mcp] OAuth local consent passcode: ${auth.oauthPasscode}`);
  } else if (auth.mode === "bearer") {
    console.error(`[local-browser-mcp] Bearer token active (${authCfg.bearerToken ? "configured" : "auto-generated"}): ${auth.bearerToken}`);
  }

  const close = async () => {
    manager.dispose();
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
    mcpUrl,
    stateless,
    auth,
    manager,
    close,
  };
}

export async function runHttpServer(config: ServerConfig): Promise<http.Server> {
  const handle = await startHttpServer(config);
  return handle.server;
}

export async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > MAX_HTTP_BODY_BYTES) {
      throw new HttpPayloadError(413, `Request body exceeds ${MAX_HTTP_BODY_BYTES} bytes limit`);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpPayloadError(400, "Invalid JSON request body");
  }
}

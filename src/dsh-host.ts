import type http from "node:http";
import { discoverBrowserEcosystem, launchLocalBrowser } from "./browser-launcher.js";
import { normalizeChannel, normalizeProfileMode, savePreferences } from "./preferences.js";
import { registerBundledSkillsWithDsh, type DshSkillsService } from "./skill-installer.js";
import type { BrowserChannel, BrowserProfileMode, SecurityPolicyConfig } from "./types.js";

export interface DshWebServerRoute {
  kind: "exact" | "prefix";
  path: string;
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>;
}

export interface DshWebServerService {
  register(route: DshWebServerRoute): () => void;
}

export interface DshHostContext {
  inject(deps: string[], callback: (ctx: DshHostContext) => void | (() => void)): void;
  effect(callback: () => void | (() => void), label?: string): void;
  webServer?: DshWebServerService;
  skills?: DshSkillsService;
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
}

function isAllowedOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Electron IPC bridge or same-origin navigation without Origin
  if (origin.startsWith("dsh-app://") || origin.startsWith("file://")) return true;
  try {
    const u = new URL(origin);
    return u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1";
  } catch {
    return false;
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > 32 * 1024) {
      throw new Error("Request body too large");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("JSON body must be an object");
  }
  return parsed as Record<string, unknown>;
}

export function mountDshRoutes(
  webServer: DshWebServerService,
  opts: { cdpUrl?: string; preferencesPath?: string } = {}
): () => void {
  const cdpUrl = opts.cdpUrl || process.env.LOCAL_BROWSER_CDP_URL || "http://127.0.0.1:9222";

  const disposers = [
    webServer.register({
      kind: "exact",
      path: "/api/local-browser-mcp/status",
      handler: async (req, res) => {
        if (!isAllowedOrigin(req)) {
          sendJson(res, 403, { error: "Forbidden origin" });
          return;
        }
        if (req.method !== "GET") {
          res.writeHead(405, { allow: "GET" });
          res.end();
          return;
        }
        try {
          const report = await discoverBrowserEcosystem(cdpUrl, opts.preferencesPath);
          sendJson(res, 200, report);
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
      },
    }),

    webServer.register({
      kind: "exact",
      path: "/api/local-browser-mcp/select",
      handler: async (req, res) => {
        if (!isAllowedOrigin(req)) {
          sendJson(res, 403, { error: "Forbidden origin" });
          return;
        }
        if (req.method !== "POST") {
          res.writeHead(405, { allow: "POST" });
          res.end();
          return;
        }
        try {
          const body = await readJsonBody(req);
          const patch: Record<string, unknown> = {};
          if ("preferredChannel" in body) {
            patch.preferredChannel = normalizeChannel(body.preferredChannel);
          }
          if ("profileMode" in body) {
            patch.profileMode = normalizeProfileMode(body.profileMode);
          }
          if ("preferredProfile" in body) {
            patch.preferredProfile =
              typeof body.preferredProfile === "string" ? body.preferredProfile : "";
          }
          if ("downloadDir" in body) {
            patch.downloadDir = typeof body.downloadDir === "string" ? body.downloadDir : "";
          }
          if ("autoLaunch" in body && typeof body.autoLaunch === "boolean") {
            patch.autoLaunch = body.autoLaunch;
          }
          if ("security" in body && body.security && typeof body.security === "object" && !Array.isArray(body.security)) {
            patch.security = body.security as Partial<SecurityPolicyConfig>;
          }
          const preferences = savePreferences(patch, opts.preferencesPath);
          const report = await discoverBrowserEcosystem(cdpUrl, opts.preferencesPath);
          sendJson(res, 200, { ok: true, preferences, report });
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      },
    }),

    webServer.register({
      kind: "exact",
      path: "/api/local-browser-mcp/launch",
      handler: async (req, res) => {
        if (!isAllowedOrigin(req)) {
          sendJson(res, 403, { error: "Forbidden origin" });
          return;
        }
        if (req.method !== "POST") {
          res.writeHead(405, { allow: "POST" });
          res.end();
          return;
        }
        try {
          const body = await readJsonBody(req);
          const channelRaw =
            typeof body.channel === "string" && body.channel !== "auto"
              ? (body.channel as BrowserChannel)
              : undefined;
          const profileDirectory =
            typeof body.profileDirectory === "string" && body.profileDirectory.trim()
              ? body.profileDirectory.trim()
              : undefined;
          const profileMode: BrowserProfileMode =
            body.profileMode === "managed" || body.profileMode === "attach"
              ? body.profileMode
              : "research";

          const launched = await launchLocalBrowser({
            channel: channelRaw,
            profileMode,
            profileDirectory,
          });
          const report = await discoverBrowserEcosystem(cdpUrl, opts.preferencesPath);
          sendJson(res, 200, { ok: true, launched, report });
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
      },
    }),
  ];

  return () => {
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // ignore cleanup error
      }
    }
  };
}

/**
 * DeepSeek Harness (DSH) Host plugin entry point.
 * Gracefully degrades to a no-op outside DSH web compositions.
 */
export function apply(ctx: DshHostContext): void {
  if (!ctx || typeof ctx.inject !== "function") return;
  ctx.inject(["webServer"], (scoped) => {
    if (!scoped.webServer) return;
    const dispose = mountDshRoutes(scoped.webServer);
    if (typeof scoped.effect === "function") {
      scoped.effect(() => dispose, "local-browser-mcp: host routes");
      return undefined;
    }
    return dispose;
  });
  ctx.inject(["skills"], (scoped) => {
    if (!scoped.skills || typeof scoped.skills.registerProvider !== "function") return;
    const dispose = registerBundledSkillsWithDsh(scoped.skills);
    if (typeof scoped.effect === "function") {
      scoped.effect(() => dispose, "local-browser-mcp: bundled skills");
      return undefined;
    }
    return dispose;
  });
}

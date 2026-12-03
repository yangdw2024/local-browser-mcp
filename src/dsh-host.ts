import type http from "node:http";
import { z } from "zod";
import {
  assertSafeProfileDirectory,
  discoverBrowserEcosystem,
  launchLocalBrowser,
} from "./browser-launcher.js";
import { LocalBrowserManager } from "./cdp-client.js";
import { buildBrowserToolSpecs, createDefaultConfig } from "./mcp-server.js";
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

export interface DshToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: {
    schema: Record<string, unknown>;
    render: (args: unknown, value: unknown) => unknown;
  };
  execute: (args: unknown, exec?: unknown) => Promise<unknown>;
}

export interface DshToolsService {
  register(definition: DshToolDefinition): () => void;
}

export interface DshHostContext {
  inject(deps: string[], callback: (ctx: DshHostContext) => void | (() => void)): void;
  effect(callback: () => void | (() => void), label?: string): void;
  get?: (name: string) => unknown;
  webServer?: DshWebServerService;
  skills?: DshSkillsService;
  tools?: DshToolsService;
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
}

export function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed === "::1" || /^\[::1\](?::\d{1,5})?$/.test(trimmed)) return true;
  if ((trimmed.match(/:/g) || []).length > 1) return false;
  const name = trimmed.split(":")[0];
  if (name === "localhost") return true;
  return /^127\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(
    name
  );
}

export function isAllowedDshRequest(
  req: http.IncomingMessage,
  opts: { requireJsonContentType?: boolean; allowSameOriginGet?: boolean } = {}
): { ok: true } | { ok: false; status: number; error: string } {
  const hostHeader = String(req.headers.host || "").trim().toLowerCase();
  if (!hostHeader) {
    return { ok: false, status: 403, error: "Missing Host header" };
  }

  const secFetchSite = String(req.headers["sec-fetch-site"] || "").trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return { ok: false, status: 403, error: `Forbidden cross-site request (${secFetchSite})` };
  }

  const origin = req.headers.origin;
  if (origin) {
    if (origin.startsWith("file://")) {
      return { ok: false, status: 403, error: "Forbidden file:// origin" };
    }
    if (!origin.startsWith("dsh-app://")) {
      let originHost: string;
      try {
        originHost = new URL(origin).host.toLowerCase();
      } catch {
        return { ok: false, status: 403, error: "Malformed Origin header" };
      }
      if (originHost !== hostHeader) {
        return { ok: false, status: 403, error: "Forbidden cross-origin request" };
      }
    }
  } else if (!(opts.allowSameOriginGet && req.method === "GET") && !isLoopbackHostHeader(hostHeader)) {
    return { ok: false, status: 403, error: "Forbidden non-loopback host without Origin" };
  }

  if (opts.requireJsonContentType) {
    const ct = String(req.headers["content-type"] || "").trim().toLowerCase();
    if (!/^application\/json(?:\s*;|$)/.test(ct)) {
      return { ok: false, status: 415, error: "Content-Type must be application/json" };
    }
  }

  return { ok: true };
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

/**
 * Convert a Zod schema node into DSH's strict JSON Schema subset
 * (`type`, `properties`, `required`, `additionalProperties`, `items`, `enum`, `const`, `oneOf`).
 */
function zodNodeToDshSchema(schema: z.ZodTypeAny): { node: Record<string, unknown>; optional: boolean } {
  let optional = false;
  let cur: z.ZodTypeAny = schema;
  const description = cur.description;

  while (cur instanceof z.ZodOptional || cur instanceof z.ZodDefault || cur instanceof z.ZodEffects) {
    if (cur instanceof z.ZodOptional || cur instanceof z.ZodDefault) {
      optional = true;
      cur = cur._def.innerType;
    } else {
      cur = cur._def.schema;
    }
  }

  let node: Record<string, unknown> = { type: "string" };
  if (cur instanceof z.ZodString) {
    node = { type: "string" };
  } else if (cur instanceof z.ZodNumber) {
    const isInt = Array.isArray(cur._def.checks) && cur._def.checks.some((c: { kind: string }) => c.kind === "int");
    node = { type: isInt ? "integer" : "number" };
  } else if (cur instanceof z.ZodBoolean) {
    node = { type: "boolean" };
  } else if (cur instanceof z.ZodEnum) {
    node = { type: "string", enum: [...cur._def.values] };
  } else if (cur instanceof z.ZodArray) {
    node = { type: "array", items: zodNodeToDshSchema(cur._def.type).node };
  } else if (cur instanceof z.ZodObject) {
    const shape = cur.shape as Record<string, z.ZodTypeAny>;
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [k, v] of Object.entries(shape)) {
      const converted = zodNodeToDshSchema(v);
      properties[k] = converted.node;
      if (!converted.optional) required.push(k);
    }
    node = {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
    };
  }

  const finalDesc = description ?? cur.description;
  if (finalDesc) {
    node.description = finalDesc;
  }
  return { node, optional };
}

export function zodInputMapToDshParameters(
  inputSchema: Record<string, z.ZodTypeAny>
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [key, field] of Object.entries(inputSchema)) {
    const converted = zodNodeToDshSchema(field);
    properties[key] = converted.node;
    if (!converted.optional) required.push(key);
  }
  return {
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

const ALLOWED_IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

interface DshAttachmentsServiceLike {
  saveImages(images: Array<{ data: Buffer; mediaType: string }>): Promise<unknown[]>;
}

interface DshLlmServiceLike {
  resolveModelInfo(
    provider: string,
    model: string,
    signal?: AbortSignal
  ): Promise<{ inputModalities?: string[] }>;
}

interface DshExecLike {
  signal?: AbortSignal;
  agent?: {
    options?: { provider?: string; model?: string };
    session?: { requestHeader?: () => { config?: { provider?: string; model?: string } } | undefined };
  };
}

async function admitToolContentForDsh(
  ctx: Pick<DshHostContext, "get"> | undefined,
  exec: unknown,
  content: unknown[]
): Promise<unknown[]> {
  const hasImages = content.some(
    (b) => b && typeof b === "object" && (b as { type?: unknown }).type === "image"
  );
  if (!hasImages) return content;

  const fallbackText = (block: Record<string, unknown>, reason: string) => ({
    type: "text",
    text: `[image unavailable: ${typeof block.mimeType === "string" ? block.mimeType : "unknown media type"}; ${reason}]`,
  });

  const decoded: Array<{ data: Buffer; mediaType: string }> = [];
  const imageIndexes: number[] = [];
  for (const [idx, raw] of content.entries()) {
    if (!raw || typeof raw !== "object") continue;
    const block = raw as Record<string, unknown>;
    if (block.type !== "image") continue;
    imageIndexes.push(idx);
    const mimeType = typeof block.mimeType === "string" ? block.mimeType : "";
    const dataStr = typeof block.data === "string" ? block.data : "";
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType) || !dataStr) {
      return content.map((b) =>
        b && typeof b === "object" && (b as { type?: unknown }).type === "image"
          ? fallbackText(b as Record<string, unknown>, "unsupported or empty image block")
          : b
      );
    }
    try {
      decoded.push({ data: Buffer.from(dataStr, "base64"), mediaType: mimeType });
    } catch {
      return content.map((b) =>
        b && typeof b === "object" && (b as { type?: unknown }).type === "image"
          ? fallbackText(b as Record<string, unknown>, "invalid base64 payload")
          : b
      );
    }
  }

  let attachments: DshAttachmentsServiceLike | undefined;
  let llm: DshLlmServiceLike | undefined;
  try {
    attachments = ctx?.get?.("attachments") as DshAttachmentsServiceLike | undefined;
    llm = ctx?.get?.("llm") as DshLlmServiceLike | undefined;
  } catch {
    attachments = undefined;
    llm = undefined;
  }

  if (!attachments || typeof attachments.saveImages !== "function") {
    return content.map((b) =>
      b && typeof b === "object" && (b as { type?: unknown }).type === "image"
        ? fallbackText(b as Record<string, unknown>, "no attachment store is mounted")
        : b
    );
  }

  const execTyped = (exec && typeof exec === "object" ? exec : {}) as DshExecLike;
  const routed = execTyped.agent?.session?.requestHeader?.()?.config;
  const provider = routed?.provider ?? execTyped.agent?.options?.provider;
  const model = routed?.model ?? execTyped.agent?.options?.model;

  if (!llm || typeof llm.resolveModelInfo !== "function" || !provider || !model) {
    return content.map((b) =>
      b && typeof b === "object" && (b as { type?: unknown }).type === "image"
        ? fallbackText(b as Record<string, unknown>, "current model route could not be resolved")
        : b
    );
  }

  try {
    const info = await llm.resolveModelInfo(provider, model, execTyped.signal);
    if (!Array.isArray(info?.inputModalities) || !info.inputModalities.includes("image")) {
      return content.map((b) =>
        b && typeof b === "object" && (b as { type?: unknown }).type === "image"
          ? fallbackText(b as Record<string, unknown>, `model "${model}" does not declare image input`)
          : b
      );
    }
    if (execTyped.signal?.aborted) {
      return content.map((b) =>
        b && typeof b === "object" && (b as { type?: unknown }).type === "image"
          ? fallbackText(b as Record<string, unknown>, "tool call was canceled before image storage")
          : b
      );
    }
    const refs = await attachments.saveImages(decoded);
    const byIndex = new Map(imageIndexes.map((idx, offset) => [idx, refs[offset]]));
    return content.map((b, idx) => {
      if (b && typeof b === "object" && (b as { type?: unknown }).type === "image") {
        const attachment = byIndex.get(idx);
        if (attachment !== undefined) {
          return { type: "image", attachment };
        }
        return fallbackText(b as Record<string, unknown>, "attachment admission returned no ref");
      }
      return b;
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "image admission rejected";
    return content.map((b) =>
      b && typeof b === "object" && (b as { type?: unknown }).type === "image"
        ? fallbackText(b as Record<string, unknown>, reason)
        : b
    );
  }
}

export function registerDshBrowserTools(
  toolsService: DshToolsService,
  manager: LocalBrowserManager,
  ctx?: Pick<DshHostContext, "get">
): () => void {
  const specs = buildBrowserToolSpecs(manager, { remoteHttp: false });
  const disposers: Array<() => void> = [];

  for (const spec of specs) {
    const zodObj = z.object(spec.inputSchema);
    const parameters = zodInputMapToDshParameters(spec.inputSchema);
    const dispose = toolsService.register({
      name: spec.name,
      description: spec.description,
      parameters,
      output: {
        schema: { type: "object" },
        render: (_args, value) => {
          const out = value as { content?: unknown };
          return Array.isArray(out?.content) ? out.content : [{ type: "text", text: JSON.stringify(value) }];
        },
      },
      execute: async (rawArgs, exec) => {
        const parsed = zodObj.parse(rawArgs && typeof rawArgs === "object" ? rawArgs : {});
        const result = await spec.handler(parsed);
        if (result.isError) {
          const first = result.content.find((c) => c.type === "text");
          throw new Error(first && first.type === "text" ? first.text : "Browser tool execution failed");
        }
        const admittedContent = Array.isArray(result.content)
          ? await admitToolContentForDsh(ctx, exec, result.content)
          : result.content;
        return { ...result, content: admittedContent };
      },
    });
    disposers.push(dispose);
  }

  return () => {
    for (const d of disposers) {
      try {
        d();
      } catch {
        // ignore cleanup error
      }
    }
  };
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
        const guard = isAllowedDshRequest(req, { allowSameOriginGet: true });
        if (!guard.ok) {
          sendJson(res, guard.status, { error: guard.error });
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
        if (req.method !== "POST") {
          res.writeHead(405, { allow: "POST" });
          res.end();
          return;
        }
        const guard = isAllowedDshRequest(req, { requireJsonContentType: true });
        if (!guard.ok) {
          sendJson(res, guard.status, { error: guard.error });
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
            const rawProf = typeof body.preferredProfile === "string" ? body.preferredProfile.trim() : "";
            patch.preferredProfile = rawProf ? assertSafeProfileDirectory(rawProf) : "";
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
        if (req.method !== "POST") {
          res.writeHead(405, { allow: "POST" });
          res.end();
          return;
        }
        const guard = isAllowedDshRequest(req, { requireJsonContentType: true });
        if (!guard.ok) {
          sendJson(res, guard.status, { error: guard.error });
          return;
        }
        try {
          const body = await readJsonBody(req);
          const channelRaw =
            typeof body.channel === "string" && body.channel !== "auto"
              ? (body.channel as BrowserChannel)
              : undefined;
          const rawProfileDir =
            typeof body.profileDirectory === "string" && body.profileDirectory.trim()
              ? body.profileDirectory.trim()
              : undefined;
          const profileDirectory = rawProfileDir ? assertSafeProfileDirectory(rawProfileDir) : undefined;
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
          const msg = err instanceof Error ? err.message : String(err);
          sendJson(res, msg.startsWith("Invalid browser profile") ? 400 : 500, { error: msg });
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
 * Registers Web routes, bundled skills, and native browser tools directly via `ctx.tools`.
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
  ctx.inject(["tools"], (scoped) => {
    if (!scoped.tools || typeof scoped.tools.register !== "function") return;
    const manager = new LocalBrowserManager({
      ...createDefaultConfig({ autoLaunch: false }),
      remoteHttp: false,
    });
    const disposeTools = registerDshBrowserTools(scoped.tools, manager, scoped);
    const cleanup = () => {
      disposeTools();
      manager.dispose();
    };
    if (typeof scoped.effect === "function") {
      scoped.effect(() => cleanup, "local-browser-mcp: native tools");
      return undefined;
    }
    return cleanup;
  });
}

import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import type http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { HttpAuthConfig } from "./types.js";

export type OAuthClientPreset = "gemini" | "chatgpt" | "claude";

export const OAUTH_CLIENT_REDIRECT_PRESETS: Record<OAuthClientPreset, string[]> = {
  gemini: [
    "https://oauth-redirect.googleusercontent.com/r/",
    "https://oauth-redirect.googleusercontent.com/a/",
    "https://oauth-redirect-sandbox.googleusercontent.com/r/",
    "https://oauth-redirect-sandbox.googleusercontent.com/a/",
    "https://oauth-redirect-test.googleusercontent.com/r/",
    "https://oauth-redirect-test.googleusercontent.com/a/",
  ],
  chatgpt: [
    "https://chatgpt.com/connector_platform_oauth_redirect",
    "https://chatgpt.com/connector/oauth/",
    "https://platform.openai.com/apps-manage/oauth",
  ],
  claude: [
    "https://claude.ai/api/mcp/auth_callback",
    "https://claude.com/api/mcp/auth_callback",
  ],
};

export const DEFAULT_ALLOWED_REDIRECT_PREFIXES: string[] = [
  ...OAUTH_CLIENT_REDIRECT_PRESETS.gemini,
  "http://127.0.0.1:",
  "http://localhost:",
  "http://[::1]:",
];

export function resolveAllowedRedirectPrefixes(opts: {
  clients?: string[];
  extraPrefixes?: string[];
} = {}): string[] {
  const prefixes = new Set<string>();
  for (const rawClient of opts.clients ?? []) {
    const key = rawClient.trim().toLowerCase() as OAuthClientPreset;
    const preset = OAUTH_CLIENT_REDIRECT_PRESETS[key];
    if (!preset) {
      throw new Error(`Unknown OAuth client preset "${rawClient}". Supported: gemini, chatgpt, claude.`);
    }
    for (const p of preset) prefixes.add(p);
  }
  for (const rawPrefix of opts.extraPrefixes ?? []) {
    const clean = rawPrefix.trim();
    if (!clean) continue;
    let parsed: URL;
    try {
      parsed = new URL(clean);
    } catch {
      throw new Error(`Invalid OAuth redirect prefix URL: "${clean}"`);
    }
    if (parsed.protocol !== "https:" && !isLoopbackAddress(parsed.hostname)) {
      throw new Error(`OAuth redirect prefix must use https:// (or loopback http://): "${clean}"`);
    }
    prefixes.add(clean);
  }
  return [...prefixes];
}

export interface RegisteredClient {
  clientId: string;
  clientSecret?: string;
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic" | "private_key_jwt";
  createdAt: number;
  lastUsedAt?: number;
  isCimd?: boolean;
}

const CIMD_CACHE_TTL_MS = 15 * 60 * 1000;
const CIMD_CACHE_MAX_ENTRIES = 200;
const CIMD_DEFAULT_TIMEOUT_MS = 4000;
const CIMD_DEFAULT_MAX_BYTES = 64 * 1024;

export function isCimdClientId(clientId: string): boolean {
  if (!clientId || !clientId.startsWith("https://")) return false;
  try {
    const parsed = new URL(clientId);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password || parsed.hash) return false;
    if (!parsed.pathname || parsed.pathname === "/") return false;
    return true;
  } catch {
    return false;
  }
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice(7);
    if (net.isIPv4(mapped)) return isPrivateOrReservedIp(mapped);
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // ULA
    if (normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb")) {
      return true; // link-local fe80::/10
    }
    if (normalized.startsWith("ff")) return true; // multicast
    return false;
  }

  return true;
}

export function validateCimdUrl(rawUrl: string): URL {
  if (!isCimdClientId(rawUrl)) {
    throw new Error("CIMD client_id must be an https:// URL with a non-root path and no userinfo or fragment.");
  }
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error(`CIMD client_id hostname "${host}" is not permitted.`);
  }
  const unbracketed = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (net.isIP(unbracketed) && isPrivateOrReservedIp(unbracketed)) {
    throw new Error(`CIMD client_id IP "${unbracketed}" is private or reserved.`);
  }
  return parsed;
}

export async function fetchAndValidateCimdDocument(
  clientIdUrl: string,
  options: {
    fetchFn?: typeof fetch;
    lookupFn?: (hostname: string) => Promise<Array<{ address: string }>>;
    timeoutMs?: number;
    maxBytes?: number;
  } = {}
): Promise<RegisteredClient> {
  const parsed = validateCimdUrl(clientIdUrl);
  const unbracketed =
    parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")
      ? parsed.hostname.slice(1, -1)
      : parsed.hostname;

  // SSRF protection: resolve DNS and reject any private/reserved address.
  // Skip live DNS only when a caller injects a mock fetchFn without a lookupFn (offline unit tests).
  const shouldLookup = !net.isIP(unbracketed) && (!options.fetchFn || Boolean(options.lookupFn));
  if (shouldLookup) {
    const addresses = options.lookupFn
      ? await options.lookupFn(parsed.hostname)
      : await dns.lookup(parsed.hostname, { all: true, verbatim: true });
    if (!addresses || addresses.length === 0) {
      throw new Error(`CIMD host "${parsed.hostname}" did not resolve to any IP address.`);
    }
    for (const addr of addresses) {
      if (isPrivateOrReservedIp(addr.address)) {
        throw new Error(`CIMD host "${parsed.hostname}" resolved to private/reserved IP "${addr.address}".`);
      }
    }
  }

  const timeoutMs = options.timeoutMs ?? CIMD_DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? CIMD_DEFAULT_MAX_BYTES;
  const fetchFn = options.fetchFn ?? fetch;

  const response = await fetchFn(parsed.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`CIMD fetch failed with HTTP ${response.status}.`);
  }

  const contentLength = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`CIMD document exceeds maximum allowed size (${maxBytes} bytes).`);
  }

  const rawText = await response.text();
  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    throw new Error(`CIMD document exceeds maximum allowed size (${maxBytes} bytes).`);
  }

  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error("CIMD document is not valid JSON.");
  }

  if (doc.client_id !== clientIdUrl) {
    throw new Error("CIMD document client_id must exactly match the client_id URL.");
  }

  const redirectUris = Array.isArray(doc.redirect_uris)
    ? doc.redirect_uris.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
    : [];
  if (redirectUris.length === 0) {
    throw new Error("CIMD document must declare at least one redirect_uri.");
  }

  const authMethodRaw = doc.token_endpoint_auth_method;
  const tokenEndpointAuthMethod: RegisteredClient["tokenEndpointAuthMethod"] =
    authMethodRaw === "client_secret_post" ||
    authMethodRaw === "client_secret_basic" ||
    authMethodRaw === "private_key_jwt"
      ? authMethodRaw
      : "none";

  const clientName =
    typeof doc.client_name === "string" && doc.client_name.trim()
      ? doc.client_name.trim().slice(0, 120)
      : parsed.hostname;

  return {
    clientId: clientIdUrl,
    clientName,
    redirectUris,
    tokenEndpointAuthMethod,
    createdAt: Math.floor(Date.now() / 1000),
    isCimd: true,
  };
}

interface PendingAuthForm {
  clientId: string;
  redirectUri: string;
  scope: string;
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  expiresAt: number;
}

interface AuthorizationCodeRecord {
  code: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  expiresAt: number;
}

interface TokenRecord {
  token: string;
  clientId: string;
  scope: string;
  expiresAt: number;
  issuedAt?: number;
}

export interface IssuedTokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

interface RotatedRefreshRecord {
  clientId: string;
  issuedResponse: IssuedTokenResponse;
  graceUntil: number;
}

interface ConsentFailureRecord {
  count: number;
  lockedUntil: number;
}

export interface OAuthSessionSummary {
  clientId: string;
  clientName: string;
  createdAt: number;
  lastUsedAt: number;
  hasActiveAccessToken: boolean;
  hasActiveRefreshToken: boolean;
  accessExpiresAt?: number;
  refreshExpiresAt?: number;
}

interface JwksCacheEntry {
  keys: Array<Record<string, unknown>>;
  fetchedAt: number;
}

export interface AuthVerificationResult {
  authorized: boolean;
  subject?: string;
  reason?: string;
}

export function isLoopbackAddress(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (h === "localhost" || h === "::1" || h === "[::1]") return true;
  return /^127\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(
    h
  );
}

export function computePkceS256(verifier: string): string {
  return crypto.createHash("sha256").update(verifier, "utf8").digest("base64url");
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

async function readRawBody(req: http.IncomingMessage, maxBytes = 64 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("Request body exceeds maximum size");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseFormOrJson(raw: string, contentType: string): Record<string, string> {
  const ct = contentType.toLowerCase();
  if (ct.includes("application/json")) {
    const parsed = JSON.parse(raw || "{}") as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  }
  const params = new URLSearchParams(raw);
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

function extractBasicAuth(req: http.IncomingMessage): { clientId: string; clientSecret: string } | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Basic ")) return null;
  try {
    const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    if (idx === -1) return null;
    return {
      clientId: decodeURIComponent(decoded.slice(0, idx)),
      clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
    };
  } catch {
    return null;
  }
}

export function isRedirectUriAllowed(uri: string, allowedPrefixes: string[]): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    if (parsed.protocol === "http:" && !isLoopbackAddress(parsed.hostname)) return false;
    return allowedPrefixes.some((prefix) => uri.startsWith(prefix));
  } catch {
    return false;
  }
}

export function getDefaultOAuthStatePath(): string {
  return path.join(os.homedir(), ".local-browser-mcp", "oauth-state.json");
}

export function getDefaultOAuthSecretPath(): string {
  return path.join(os.homedir(), ".local-browser-mcp", "gateway-secret.json");
}

export function writeFileAtomicSync(filePath: string, content: string, mode = 0o600): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString("hex")}`;
  fs.writeFileSync(tmp, content, { encoding: "utf8", mode });
  let lastErr: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") {
        break;
      }
      // Brief synchronous backoff for Windows AV/indexer transient locks
      const until = Date.now() + 20 * (attempt + 1);
      while (Date.now() < until) {
        // spin briefly
      }
    }
  }
  try {
    fs.copyFileSync(tmp, filePath);
    try {
      fs.chmodSync(filePath, mode);
    } catch {
      // ignore chmod on Windows
    }
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup
    }
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup
    }
    throw lastErr;
  }
}

interface PersistedSecretFile {
  version: 1;
  oauthPasscode?: string;
  adminToken?: string;
  updatedAt: string;
}

function readSecretFileRaw(secretPath: string): Partial<PersistedSecretFile> {
  if (!secretPath || !fs.existsSync(secretPath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(secretPath, "utf8")) as Partial<PersistedSecretFile>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadPersistedPasscode(secretPath: string = getDefaultOAuthSecretPath()): string | null {
  const parsed = readSecretFileRaw(secretPath);
  if (typeof parsed.oauthPasscode === "string" && parsed.oauthPasscode.trim().length >= 6) {
    return parsed.oauthPasscode.trim();
  }
  return null;
}

export function savePersistedPasscode(passcode: string, secretPath: string = getDefaultOAuthSecretPath()): void {
  if (!secretPath) return;
  const existing = readSecretFileRaw(secretPath);
  const payload: PersistedSecretFile = {
    version: 1,
    ...(typeof existing.adminToken === "string" ? { adminToken: existing.adminToken } : {}),
    oauthPasscode: passcode,
    updatedAt: new Date().toISOString(),
  };
  writeFileAtomicSync(secretPath, JSON.stringify(payload, null, 2) + "\n", 0o600);
}

export function loadPersistedAdminToken(secretPath: string = getDefaultOAuthSecretPath()): string | null {
  const parsed = readSecretFileRaw(secretPath);
  if (typeof parsed.adminToken === "string" && parsed.adminToken.trim().length >= 16) {
    return parsed.adminToken.trim();
  }
  return null;
}

export function savePersistedAdminToken(adminToken: string, secretPath: string = getDefaultOAuthSecretPath()): void {
  if (!secretPath) return;
  const existing = readSecretFileRaw(secretPath);
  const payload: PersistedSecretFile = {
    version: 1,
    ...(typeof existing.oauthPasscode === "string" ? { oauthPasscode: existing.oauthPasscode } : {}),
    adminToken,
    updatedAt: new Date().toISOString(),
  };
  writeFileAtomicSync(secretPath, JSON.stringify(payload, null, 2) + "\n", 0o600);
}

interface PersistedOAuthState {
  version: 1;
  clients: RegisteredClient[];
  accessTokens: TokenRecord[];
  refreshTokens: TokenRecord[];
}

const DEFAULT_ACCESS_TOKEN_TTL_SEC = 12 * 3600; // 12h (server-checked opaque token, instantly revocable)
const DEFAULT_REFRESH_TOKEN_TTL_SEC = 90 * 24 * 3600; // 90d sliding window
const DEFAULT_REFRESH_GRACE_SEC = 120; // 120s idempotent retry grace window
const DEFAULT_MAX_CONSENT_FAILURES = 5;
const DEFAULT_LOCKOUT_WINDOW_SEC = 15 * 60; // 15m

export class HttpAuthController {
  public readonly mode: HttpAuthConfig["mode"];
  private _oauthPasscode: string;
  public readonly bearerToken: string;
  public readonly statePath: string | null;
  public readonly secretPath: string | null;
  public readonly accessTokenTtlSec: number;
  public readonly refreshTokenTtlSec: number;
  public readonly refreshGraceSec: number;
  public readonly maxConsentFailures: number;
  public readonly lockoutWindowSec: number;
  private readonly allowedRedirectPrefixes: string[];
  private readonly clients = new Map<string, RegisteredClient>();
  private readonly cimdCache = new Map<string, { client: RegisteredClient; expiresAt: number }>();
  private readonly pendingForms = new Map<string, PendingAuthForm>();
  private readonly authCodes = new Map<string, AuthorizationCodeRecord>();
  private readonly accessTokens = new Map<string, TokenRecord>();
  private readonly refreshTokens = new Map<string, TokenRecord>();
  private readonly rotatedRefreshTokens = new Map<string, RotatedRefreshRecord>();
  private readonly consentFailures = new Map<string, ConsentFailureRecord>();
  private readonly jwksCache = new Map<string, JwksCacheEntry>();

  get oauthPasscode(): string {
    return this._oauthPasscode;
  }

  constructor(private readonly config: HttpAuthConfig) {
    this.mode = config.mode;
    this.bearerToken = config.bearerToken || crypto.randomBytes(24).toString("base64url");
    this.statePath =
      config.mode === "oauth"
        ? config.oauthStatePath === "memory"
          ? null
          : config.oauthStatePath || getDefaultOAuthStatePath()
        : null;
    this.secretPath =
      config.mode === "oauth"
        ? config.oauthSecretPath === "memory" || config.oauthStatePath === "memory"
          ? null
          : config.oauthSecretPath || getDefaultOAuthSecretPath()
        : null;

    this.accessTokenTtlSec = Math.min(Math.max(300, config.accessTokenTtlSec ?? DEFAULT_ACCESS_TOKEN_TTL_SEC), 86400);
    this.refreshTokenTtlSec = Math.min(
      Math.max(3600, config.refreshTokenTtlSec ?? DEFAULT_REFRESH_TOKEN_TTL_SEC),
      365 * 24 * 3600
    );
    this.refreshGraceSec = Math.min(Math.max(0, config.refreshGraceSec ?? DEFAULT_REFRESH_GRACE_SEC), 600);
    this.maxConsentFailures = Math.min(Math.max(1, config.maxConsentFailures ?? DEFAULT_MAX_CONSENT_FAILURES), 50);
    this.lockoutWindowSec = Math.min(Math.max(10, config.lockoutWindowSec ?? DEFAULT_LOCKOUT_WINDOW_SEC), 86400);

    if (config.oauthPasscode && config.oauthPasscode.trim()) {
      this._oauthPasscode = config.oauthPasscode.trim();
    } else if (this.secretPath) {
      const persisted = loadPersistedPasscode(this.secretPath);
      if (persisted) {
        this._oauthPasscode = persisted;
      } else {
        this._oauthPasscode = crypto.randomBytes(12).toString("base64url");
        try {
          savePersistedPasscode(this._oauthPasscode, this.secretPath);
        } catch {
          // best effort
        }
      }
    } else {
      this._oauthPasscode = crypto.randomBytes(12).toString("base64url");
    }

    this.allowedRedirectPrefixes = [
      ...DEFAULT_ALLOWED_REDIRECT_PREFIXES,
      ...(config.allowedRedirectPrefixes ?? []),
    ];

    if (this.statePath) {
      this.loadPersistedState();
      this.pruneStaleClients();
    }

    // Pre-register optional manual OAuth client (for Gemini "Additional settings -> Show more")
    if (config.oauthClientId) {
      this.clients.set(config.oauthClientId, {
        clientId: config.oauthClientId,
        clientSecret: config.oauthClientSecret,
        clientName: "Manual OAuth Client",
        redirectUris: [...this.allowedRedirectPrefixes],
        tokenEndpointAuthMethod: config.oauthClientSecret ? "client_secret_post" : "none",
        createdAt: Math.floor(Date.now() / 1000),
      });
    }
  }

  resolveIssuer(req: http.IncomingMessage): string {
    if (this.config.publicUrl) {
      return this.config.publicUrl.replace(/\/+$/, "");
    }
    const rawHostHeader = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
    const safeHostHeader =
      rawHostHeader && !/[\s/@\\]/.test(rawHostHeader) ? rawHostHeader : "127.0.0.1:8765";

    const xfProtoRaw = typeof req.headers["x-forwarded-proto"] === "string"
      ? req.headers["x-forwarded-proto"].split(",")[0].trim().toLowerCase()
      : undefined;
    const xfHostRaw = typeof req.headers["x-forwarded-host"] === "string"
      ? req.headers["x-forwarded-host"].split(",")[0].trim()
      : undefined;

    const isTrustedForwardedHost = (candidate: string | undefined): candidate is string => {
      if (!candidate || /[\s/@\\]/.test(candidate)) return false;
      const lower = candidate.toLowerCase();
      if (lower === safeHostHeader.toLowerCase()) return true;
      const hostOnly = lower.replace(/^(\[[^\]]+\]|[^:]+)(?::\d+)?$/, "$1");
      return (
        hostOnly === "127.0.0.1" ||
        hostOnly === "localhost" ||
        hostOnly === "[::1]" ||
        hostOnly.endsWith(".trycloudflare.com") ||
        hostOnly.endsWith(".ts.net")
      );
    };

    const trustedXfHost = isTrustedForwardedHost(xfHostRaw) ? xfHostRaw : undefined;
    const proto =
      trustedXfHost && (xfProtoRaw === "http" || xfProtoRaw === "https")
        ? xfProtoRaw
        : xfProtoRaw === "https" && (req.headers["cf-visitor"] || req.headers["tailscale-user-login"])
          ? "https"
          : "http";
    const host = trustedXfHost || safeHostHeader;
    return `${proto}://${host}`.replace(/\/+$/, "");
  }

  sendUnauthorized(req: http.IncomingMessage, res: http.ServerResponse, reason?: string): void {
    const issuer = this.resolveIssuer(req);
    let resourcePath = "/mcp";
    try {
      const reqUrl = new URL(req.url ?? "/mcp", "http://127.0.0.1");
      const norm = reqUrl.pathname.replace(/\/+$/, "");
      if (norm && norm !== "/") {
        resourcePath = norm;
      }
    } catch {
      // fallback to /mcp
    }
    const challenge =
      this.mode === "oauth"
        ? `Bearer realm="local-browser-mcp", resource_metadata="${issuer}/.well-known/oauth-protected-resource${resourcePath}", scope="mcp:read mcp:write"`
        : `Bearer realm="local-browser-mcp"`;
    sendJson(
      res,
      401,
      { error: "unauthorized", error_description: reason ?? "Valid credentials required." },
      { "WWW-Authenticate": challenge }
    );
  }

  /**
   * Handle OAuth 2.1 discovery, registration, authorization, token, and revocation routes.
   * Returns true if the request was handled by this controller.
   */
  async handleAuthRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL
  ): Promise<boolean> {
    if (this.mode !== "oauth") {
      return false;
    }

    const p = url.pathname;
    const method = req.method ?? "GET";
    const metadataCorsHeaders: Record<string, string> = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, HEAD, OPTIONS",
      "access-control-allow-headers": "Content-Type, Authorization, Accept, MCP-Protocol-Version",
      "access-control-max-age": "600",
    };

    // RFC 9728: OAuth Protected Resource Metadata
    if (
      (method === "GET" || method === "HEAD" || method === "OPTIONS") &&
      (p === "/.well-known/oauth-protected-resource" ||
        p.startsWith("/.well-known/oauth-protected-resource/"))
    ) {
      if (method === "OPTIONS") {
        res.writeHead(204, metadataCorsHeaders);
        res.end();
        return true;
      }
      if (method === "HEAD") {
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          ...metadataCorsHeaders,
        });
        res.end();
        return true;
      }
      const issuer = this.resolveIssuer(req);
      const resourcePath =
        p === "/.well-known/oauth-protected-resource"
          ? "/mcp"
          : p.slice("/.well-known/oauth-protected-resource".length);
      sendJson(
        res,
        200,
        {
          resource: `${issuer}${resourcePath}`,
          authorization_servers: [issuer],
          bearer_methods_supported: ["header"],
          scopes_supported: ["mcp:read", "mcp:write"],
        },
        metadataCorsHeaders
      );
      return true;
    }

    // RFC 8414: OAuth 2.0 Authorization Server Metadata (root, path-inserted, and OpenID discovery aliases)
    if (
      (method === "GET" || method === "HEAD" || method === "OPTIONS") &&
      (p === "/.well-known/oauth-authorization-server" ||
        p.startsWith("/.well-known/oauth-authorization-server/") ||
        p === "/.well-known/openid-configuration" ||
        p.startsWith("/.well-known/openid-configuration/"))
    ) {
      if (method === "OPTIONS") {
        res.writeHead(204, metadataCorsHeaders);
        res.end();
        return true;
      }
      if (method === "HEAD") {
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          ...metadataCorsHeaders,
        });
        res.end();
        return true;
      }
      const issuer = this.resolveIssuer(req);
      sendJson(
        res,
        200,
        {
          issuer,
          authorization_endpoint: `${issuer}/oauth/authorize`,
          token_endpoint: `${issuer}/oauth/token`,
          registration_endpoint: `${issuer}/oauth/register`,
          revocation_endpoint: `${issuer}/oauth/revoke`,
          response_types_supported: ["code"],
          response_modes_supported: ["query"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic", "private_key_jwt"],
          scopes_supported: ["mcp:read", "mcp:write"],
          authorization_response_iss_parameter_supported: true,
          client_id_metadata_document_supported: true,
        },
        metadataCorsHeaders
      );
      return true;
    }

    // RFC 7591: Dynamic Client Registration
    if (req.method === "POST" && p === "/oauth/register") {
      await this.handleRegister(req, res);
      return true;
    }

    // OAuth 2.1 Authorization Endpoint
    if (p === "/oauth/authorize" && req.method === "GET") {
      await this.handleAuthorizeGet(res, url);
      return true;
    }
    if (p === "/oauth/authorize" && req.method === "POST") {
      await this.handleAuthorizePost(req, res);
      return true;
    }

    // OAuth 2.1 Token Endpoint
    if (p === "/oauth/token" && req.method === "POST") {
      await this.handleToken(req, res);
      return true;
    }

    // Token Revocation Endpoint
    if (p === "/oauth/revoke" && req.method === "POST") {
      await this.handleRevoke(req, res);
      return true;
    }

    return false;
  }

  private async handleRegister(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      const raw = await readRawBody(req);
      const body = JSON.parse(raw || "{}") as Record<string, unknown>;
      const redirectUris = Array.isArray(body.redirect_uris)
        ? body.redirect_uris.filter((u): u is string => typeof u === "string")
        : [];

      if (redirectUris.length === 0) {
        sendJson(res, 400, {
          error: "invalid_redirect_uri",
          error_description: "At least one redirect_uri is required.",
        });
        return;
      }

      for (const uri of redirectUris) {
        if (!isRedirectUriAllowed(uri, this.allowedRedirectPrefixes)) {
          sendJson(res, 400, {
            error: "invalid_redirect_uri",
            error_description: `Redirect URI "${uri}" is not in the trusted allowlist (Google Gemini or localhost).`,
          });
          return;
        }
      }

      const authMethodRaw = body.token_endpoint_auth_method;
      const tokenEndpointAuthMethod: RegisteredClient["tokenEndpointAuthMethod"] =
        authMethodRaw === "client_secret_post" || authMethodRaw === "client_secret_basic"
          ? authMethodRaw
          : "none";

      const clientId = `lbm_${crypto.randomBytes(16).toString("hex")}`;
      const clientSecret =
        tokenEndpointAuthMethod === "none" ? undefined : crypto.randomBytes(24).toString("base64url");
      const clientName =
        typeof body.client_name === "string" && body.client_name.trim()
          ? body.client_name.trim().slice(0, 120)
          : "MCP Client";

      const client: RegisteredClient = {
        clientId,
        clientSecret,
        clientName,
        redirectUris,
        tokenEndpointAuthMethod,
        createdAt: Math.floor(Date.now() / 1000),
      };
      this.clients.set(clientId, client);
      this.persistState();

      sendJson(res, 201, {
        client_id: client.clientId,
        ...(client.clientSecret ? { client_secret: client.clientSecret } : {}),
        client_id_issued_at: client.createdAt,
        client_name: client.clientName,
        redirect_uris: client.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: client.tokenEndpointAuthMethod,
      });
    } catch (err) {
      sendJson(res, 400, {
        error: "invalid_client_metadata",
        error_description: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private validateClientRedirect(client: RegisteredClient, redirectUri: string): boolean {
    if (!isRedirectUriAllowed(redirectUri, this.allowedRedirectPrefixes)) return false;
    // Manual client stores allowed prefixes; DCR clients store exact URIs
    return client.redirectUris.some((entry) => entry === redirectUri || redirectUri.startsWith(entry));
  }

  private async resolveOrFetchClient(clientId: string): Promise<RegisteredClient | null> {
    const registered = this.clients.get(clientId);
    if (registered) return registered;
    if (!isCimdClientId(clientId)) return null;

    const now = Date.now();
    const cached = this.cimdCache.get(clientId);
    if (cached && cached.expiresAt > now) {
      return cached.client;
    }
    this.cimdCache.delete(clientId);

    try {
      const client = await fetchAndValidateCimdDocument(clientId);
      if (this.cimdCache.size >= CIMD_CACHE_MAX_ENTRIES) {
        const oldestKey = this.cimdCache.keys().next().value;
        if (oldestKey !== undefined) this.cimdCache.delete(oldestKey);
      }
      this.cimdCache.set(clientId, { client, expiresAt: now + CIMD_CACHE_TTL_MS });
      return client;
    } catch {
      return null;
    }
  }

  private async handleAuthorizeGet(res: http.ServerResponse, url: URL): Promise<void> {
    const responseType = url.searchParams.get("response_type");
    const clientId = url.searchParams.get("client_id") ?? "";
    const redirectUri = url.searchParams.get("redirect_uri") ?? "";
    const state = url.searchParams.get("state") ?? undefined;
    const scope = url.searchParams.get("scope") ?? "mcp:read mcp:write";
    const codeChallenge = url.searchParams.get("code_challenge") ?? "";
    const codeChallengeMethod = url.searchParams.get("code_challenge_method") ?? "";

    const client = await this.resolveOrFetchClient(clientId);
    if (!client) {
      sendJson(res, 400, { error: "invalid_client", error_description: "Unknown client_id." });
      return;
    }
    if (!this.validateClientRedirect(client, redirectUri)) {
      sendJson(res, 400, { error: "invalid_redirect_uri", error_description: "Unregistered or disallowed redirect_uri." });
      return;
    }
    if (responseType !== "code") {
      sendJson(res, 400, { error: "unsupported_response_type", error_description: "Only response_type=code is supported." });
      return;
    }
    if (!codeChallenge || codeChallengeMethod !== "S256") {
      sendJson(res, 400, {
        error: "invalid_request",
        error_description: "OAuth 2.1 requires PKCE with code_challenge_method=S256.",
      });
      return;
    }

    this.gcExpired();
    const formToken = crypto.randomBytes(20).toString("hex");
    this.pendingForms.set(formToken, {
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge,
      codeChallengeMethod: "S256",
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Authorize local-browser-mcp</title>
<style>
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; background:#0f172a; color:#f1f5f9; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:16px; }
  .card { width:100%; max-width:440px; background:#1e293b; border:1px solid #334155; border-radius:16px; padding:24px; box-shadow:0 20px 50px rgba(0,0,0,0.45); }
  h1 { margin:0 0 8px; font-size:20px; }
  p { margin:0 0 14px; color:#94a3b8; font-size:13.5px; line-height:1.5; }
  .meta { background:#0b1220; border:1px solid #334155; border-radius:10px; padding:10px 12px; font-size:12.5px; margin-bottom:16px; word-break:break-all; }
  label { display:block; font-size:13px; font-weight:600; margin-bottom:6px; }
  input[type=password] { width:100%; box-sizing:border-box; padding:10px 12px; border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc; font-size:14px; margin-bottom:16px; }
  .actions { display:flex; gap:10px; }
  button { flex:1; border:0; border-radius:10px; padding:10px 14px; font-weight:600; cursor:pointer; font-size:14px; }
  .approve { background:linear-gradient(135deg,#38bdf8,#34d399); color:#0f172a; }
  .deny { background:#334155; color:#f1f5f9; }
</style>
</head>
<body>
<div class="card">
  <h1>Authorize Local Browser MCP</h1>
  <p>An AI client wants to connect to your local <b>local-browser-mcp</b> server. Enter the local passcode printed in your terminal to approve.</p>
  <div class="meta">
    <div><b>Client:</b> ${escapeHtml(client.clientName)} (${escapeHtml(client.clientId)})</div>
    <div><b>Scopes:</b> ${escapeHtml(scope)}</div>
    <div><b>Redirect:</b> ${escapeHtml(redirectUri)}</div>
  </div>
  <form method="POST" action="/oauth/authorize">
    <input type="hidden" name="form_token" value="${escapeHtml(formToken)}" />
    <label for="passcode">Local Passcode</label>
    <input id="passcode" name="passcode" type="password" required autocomplete="off" placeholder="Paste passcode from terminal" />
    <div class="actions">
      <button class="deny" type="submit" name="decision" value="deny">Deny</button>
      <button class="approve" type="submit" name="decision" value="approve">Approve</button>
    </div>
  </form>
</div>
</body>
</html>`;

    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-frame-options": "DENY",
      // Omit form-action: Chromium enforces form-action across the entire 302 redirect chain
      // (e.g. oauth-redirect.googleusercontent.com -> myaccount.google.com -> gemini.google.com).
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    });
    res.end(html);
  }

  private async handleAuthorizePost(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const raw = await readRawBody(req);
    const body = parseFormOrJson(raw, String(req.headers["content-type"] ?? ""));
    const formToken = body.form_token ?? "";
    const pending = this.pendingForms.get(formToken);
    if (!pending || pending.expiresAt < Date.now()) {
      this.pendingForms.delete(formToken);
      sendJson(res, 400, { error: "invalid_request", error_description: "Authorization session expired or invalid." });
      return;
    }

    const redirect = new URL(pending.redirectUri);
    if (body.decision === "deny") {
      this.pendingForms.delete(formToken);
      redirect.searchParams.set("error", "access_denied");
      if (pending.state) redirect.searchParams.set("state", pending.state);
      res.writeHead(302, { Location: redirect.toString(), "cache-control": "no-store" });
      res.end();
      return;
    }

    const remoteIp = req.socket?.remoteAddress ?? "unknown";
    const lockoutKey = `${pending.clientId}:${remoteIp}`;
    const ipLockoutKey = `ip:${remoteIp}`;
    const failureRec = this.consentFailures.get(lockoutKey);
    const ipFailureRec = this.consentFailures.get(ipLockoutKey);
    const now = Date.now();
    const wantsHtml =
      typeof req.headers.accept === "string" &&
      req.headers.accept.includes("text/html") &&
      !req.headers.accept.includes("application/json");

    const activeLockUntil = Math.max(
      failureRec && failureRec.lockedUntil > now ? failureRec.lockedUntil : 0,
      ipFailureRec && ipFailureRec.lockedUntil > now ? ipFailureRec.lockedUntil : 0
    );

    if (activeLockUntil > now) {
      const retryAfterSec = Math.max(1, Math.ceil((activeLockUntil - now) / 1000));
      if (wantsHtml) {
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Locked</title><style>body{margin:0;font-family:sans-serif;background:#0f172a;color:#f1f5f9;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:16px}.card{max-width:420px;background:#1e293b;border:1px solid #f87171;border-radius:14px;padding:22px}h1{margin:0 0 8px;font-size:18px;color:#f87171}p{color:#cbd5e1;font-size:13.5px;line-height:1.5}</style></head><body><div class="card"><h1>Too Many Invalid Attempts</h1><p>Authorization is temporarily locked for ${retryAfterSec}s due to repeated invalid passcodes. Check the current passcode in your local Sidecar panel and try again later.</p></div></body></html>`;
        res.writeHead(429, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "retry-after": String(retryAfterSec),
        });
        res.end(html);
      } else {
        sendJson(
          res,
          429,
          {
            error: "temporarily_locked",
            error_description: `Too many invalid passcode attempts. Retry after ${retryAfterSec}s.`,
            retry_after: retryAfterSec,
          },
          { "Retry-After": String(retryAfterSec) }
        );
      }
      return;
    }

    const supplied = body.passcode ?? "";
    if (!timingSafeStringEqual(supplied, this._oauthPasscode)) {
      const nextCount = (failureRec && failureRec.lockedUntil <= now ? failureRec.count : 0) + 1;
      const nextIpCount = (ipFailureRec && ipFailureRec.lockedUntil <= now ? ipFailureRec.count : 0) + 1;
      const locked = nextCount >= this.maxConsentFailures || nextIpCount >= this.maxConsentFailures;
      this.consentFailures.set(lockoutKey, {
        count: nextCount >= this.maxConsentFailures ? 0 : nextCount,
        lockedUntil: nextCount >= this.maxConsentFailures ? now + this.lockoutWindowSec * 1000 : 0,
      });
      this.consentFailures.set(ipLockoutKey, {
        count: nextIpCount >= this.maxConsentFailures ? 0 : nextIpCount,
        lockedUntil: nextIpCount >= this.maxConsentFailures ? now + this.lockoutWindowSec * 1000 : 0,
      });
      if (locked) {
        if (wantsHtml) {
          const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Locked</title><style>body{margin:0;font-family:sans-serif;background:#0f172a;color:#f1f5f9;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:16px}.card{max-width:420px;background:#1e293b;border:1px solid #f87171;border-radius:14px;padding:22px}h1{margin:0 0 8px;font-size:18px;color:#f87171}p{color:#cbd5e1;font-size:13.5px;line-height:1.5}</style></head><body><div class="card"><h1>Too Many Invalid Attempts</h1><p>Authorization is temporarily locked for ${this.lockoutWindowSec}s due to repeated invalid passcodes. Check the current passcode in your local Sidecar panel and try again later.</p></div></body></html>`;
          res.writeHead(429, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "retry-after": String(this.lockoutWindowSec),
          });
          res.end(html);
        } else {
          sendJson(
            res,
            429,
            {
              error: "temporarily_locked",
              error_description: `Too many invalid passcode attempts. Locked for ${this.lockoutWindowSec}s.`,
              retry_after: this.lockoutWindowSec,
            },
            { "Retry-After": String(this.lockoutWindowSec) }
          );
        }
        return;
      }
      const remaining = Math.min(this.maxConsentFailures - nextCount, this.maxConsentFailures - nextIpCount);
      if (wantsHtml) {
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Invalid Passcode</title><style>body{margin:0;font-family:sans-serif;background:#0f172a;color:#f1f5f9;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:16px}.card{max-width:420px;background:#1e293b;border:1px solid #fbbf24;border-radius:14px;padding:22px}h1{margin:0 0 8px;font-size:18px;color:#fbbf24}p{color:#cbd5e1;font-size:13.5px;line-height:1.5}a{color:#38bdf8}</style></head><body><div class="card"><h1>Invalid Local Passcode</h1><p>The passcode did not match (${remaining} attempt(s) remaining before temporary lockout). Please go back and paste the exact passcode from your local Sidecar panel.</p></div></body></html>`;
        res.writeHead(403, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(html);
      } else {
        sendJson(res, 403, {
          error: "access_denied",
          error_description: `Invalid local passcode (${remaining} attempt(s) remaining).`,
        });
      }
      return;
    }

    this.consentFailures.delete(lockoutKey);
    this.consentFailures.delete(ipLockoutKey);

    this.pendingForms.delete(formToken);
    const code = crypto.randomBytes(24).toString("base64url");
    this.authCodes.set(code, {
      code,
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      scope: pending.scope,
      codeChallenge: pending.codeChallenge,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    redirect.searchParams.set("code", code);
    redirect.searchParams.set("iss", this.resolveIssuer(req));
    if (pending.state) redirect.searchParams.set("state", pending.state);
    res.writeHead(302, { Location: redirect.toString(), "cache-control": "no-store" });
    res.end();
  }

  private async handleToken(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    this.gcExpired();
    const raw = await readRawBody(req);
    const body = parseFormOrJson(raw, String(req.headers["content-type"] ?? ""));
    const basic = extractBasicAuth(req);
    const clientId = basic?.clientId ?? body.client_id ?? "";
    const clientSecret = basic?.clientSecret ?? body.client_secret;
    const grantType = body.grant_type ?? "";

    const client = await this.resolveOrFetchClient(clientId);
    if (!client) {
      sendJson(res, 401, { error: "invalid_client", error_description: "Unknown client_id." });
      return;
    }
    if (client.clientSecret) {
      if (!clientSecret || !timingSafeStringEqual(clientSecret, client.clientSecret)) {
        sendJson(res, 401, { error: "invalid_client", error_description: "Invalid client_secret." });
        return;
      }
    }

    if (grantType === "authorization_code") {
      const code = body.code ?? "";
      const redirectUri = body.redirect_uri ?? "";
      const codeVerifier = body.code_verifier ?? "";

      const record = this.authCodes.get(code);
      if (!record) {
        sendJson(res, 400, { error: "invalid_grant", error_description: "Authorization code not found or already used." });
        return;
      }
      // Single-use code: delete immediately
      this.authCodes.delete(code);

      if (record.expiresAt < Date.now()) {
        sendJson(res, 400, { error: "invalid_grant", error_description: "Authorization code expired." });
        return;
      }
      if (record.clientId !== clientId || record.redirectUri !== redirectUri) {
        sendJson(res, 400, { error: "invalid_grant", error_description: "client_id or redirect_uri mismatch." });
        return;
      }
      if (!codeVerifier || computePkceS256(codeVerifier) !== record.codeChallenge) {
        sendJson(res, 400, { error: "invalid_grant", error_description: "PKCE code_verifier verification failed." });
        return;
      }

      const issued = this.issueTokens(clientId, record.scope);
      sendJson(res, 200, issued);
      return;
    }

    if (grantType === "refresh_token") {
      const refresh = body.refresh_token ?? "";
      const now = Date.now();
      // Idempotent grace-window replay: if a concurrent retry/multi-device refresh submits
      // the immediately-prior refresh_token within refreshGraceSec, return the same newly-issued pair
      // instead of invalidating the user's long-lived Gemini session.
      const rotated = this.rotatedRefreshTokens.get(refresh);
      if (rotated && rotated.clientId === clientId && rotated.graceUntil >= now) {
        sendJson(res, 200, rotated.issuedResponse);
        return;
      }

      const record = this.refreshTokens.get(refresh);
      if (!record || record.expiresAt < now || record.clientId !== clientId) {
        this.refreshTokens.delete(refresh);
        sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid or expired refresh_token." });
        return;
      }
      // Rotate refresh token with grace-window cache
      this.refreshTokens.delete(refresh);
      const issued = this.issueTokens(clientId, record.scope);
      if (this.refreshGraceSec > 0) {
        this.rotatedRefreshTokens.set(refresh, {
          clientId,
          issuedResponse: issued,
          graceUntil: now + this.refreshGraceSec * 1000,
        });
      }
      sendJson(res, 200, issued);
      return;
    }

    sendJson(res, 400, { error: "unsupported_grant_type", error_description: `Unsupported grant_type "${grantType}".` });
  }

  private async handleRevoke(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const raw = await readRawBody(req);
    const body = parseFormOrJson(raw, String(req.headers["content-type"] ?? ""));
    const token = body.token ?? "";
    if (token) {
      this.accessTokens.delete(token);
      this.refreshTokens.delete(token);
      this.persistState();
    }
    res.writeHead(200, { "cache-control": "no-store" });
    res.end();
  }

  private issueTokens(clientId: string, scope: string): IssuedTokenResponse {
    const accessToken = `lbm_at_${crypto.randomBytes(28).toString("base64url")}`;
    const refreshToken = `lbm_rt_${crypto.randomBytes(28).toString("base64url")}`;
    const expiresIn = this.accessTokenTtlSec;
    const now = Date.now();

    const client = this.clients.get(clientId);
    if (client) {
      client.lastUsedAt = Math.floor(now / 1000);
    }

    this.accessTokens.set(accessToken, {
      token: accessToken,
      clientId,
      scope,
      issuedAt: now,
      expiresAt: now + expiresIn * 1000,
    });
    this.refreshTokens.set(refreshToken, {
      token: refreshToken,
      clientId,
      scope,
      issuedAt: now,
      expiresAt: now + this.refreshTokenTtlSec * 1000,
    });
    this.persistState();

    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: expiresIn,
      refresh_token: refreshToken,
      scope,
    };
  }

  listSessions(): OAuthSessionSummary[] {
    this.gcExpired();
    const now = Date.now();
    const out: OAuthSessionSummary[] = [];
    for (const c of this.clients.values()) {
      let accessExpiresAt: number | undefined;
      let refreshExpiresAt: number | undefined;
      for (const at of this.accessTokens.values()) {
        if (at.clientId === c.clientId && at.expiresAt > now) {
          accessExpiresAt = Math.max(accessExpiresAt ?? 0, at.expiresAt);
        }
      }
      for (const rt of this.refreshTokens.values()) {
        if (rt.clientId === c.clientId && rt.expiresAt > now) {
          refreshExpiresAt = Math.max(refreshExpiresAt ?? 0, rt.expiresAt);
        }
      }
      out.push({
        clientId: c.clientId,
        clientName: c.clientName,
        createdAt: c.createdAt,
        lastUsedAt: c.lastUsedAt ?? c.createdAt,
        hasActiveAccessToken: Boolean(accessExpiresAt),
        hasActiveRefreshToken: Boolean(refreshExpiresAt),
        ...(accessExpiresAt ? { accessExpiresAt } : {}),
        ...(refreshExpiresAt ? { refreshExpiresAt } : {}),
      });
    }
    return out.sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  }

  revokeClient(clientId: string): { removedClient: boolean; revokedAccessTokens: number; revokedRefreshTokens: number } {
    let revokedAccessTokens = 0;
    let revokedRefreshTokens = 0;
    for (const [k, v] of this.accessTokens) {
      if (v.clientId === clientId) {
        this.accessTokens.delete(k);
        revokedAccessTokens += 1;
      }
    }
    for (const [k, v] of this.refreshTokens) {
      if (v.clientId === clientId) {
        this.refreshTokens.delete(k);
        revokedRefreshTokens += 1;
      }
    }
    for (const [k, v] of this.rotatedRefreshTokens) {
      if (v.clientId === clientId) {
        this.rotatedRefreshTokens.delete(k);
      }
    }
    const removedClient = this.clients.delete(clientId);
    this.persistState();
    return { removedClient, revokedAccessTokens, revokedRefreshTokens };
  }

  revokeAllSessions(opts: { clearClients?: boolean } = {}): {
    revokedAccessTokens: number;
    revokedRefreshTokens: number;
    revokedClients: number;
  } {
    const revokedAccessTokens = this.accessTokens.size;
    const revokedRefreshTokens = this.refreshTokens.size;
    this.accessTokens.clear();
    this.refreshTokens.clear();
    this.rotatedRefreshTokens.clear();
    this.authCodes.clear();
    this.pendingForms.clear();
    let revokedClients = 0;
    if (opts.clearClients) {
      for (const id of [...this.clients.keys()]) {
        if (this.config.oauthClientId && id === this.config.oauthClientId) continue;
        this.clients.delete(id);
        revokedClients += 1;
      }
    }
    this.persistState();
    return { revokedAccessTokens, revokedRefreshTokens, revokedClients };
  }

  rotatePasscode(
    newPasscode?: string,
    opts: { revokeExisting?: boolean; clearClients?: boolean } = {}
  ): {
    passcode: string;
    revoked: { revokedAccessTokens: number; revokedRefreshTokens: number; revokedClients: number };
  } {
    const clean = (newPasscode ?? "").trim();
    const next = clean.length >= 6 ? clean : crypto.randomBytes(12).toString("base64url");
    this._oauthPasscode = next;
    this.consentFailures.clear();
    if (this.secretPath) {
      try {
        savePersistedPasscode(next, this.secretPath);
      } catch {
        // best effort
      }
    }
    const revoked = opts.revokeExisting
      ? this.revokeAllSessions({ clearClients: opts.clearClients })
      : { revokedAccessTokens: 0, revokedRefreshTokens: 0, revokedClients: 0 };
    return { passcode: next, revoked };
  }

  pruneStaleClients(maxIdleDays = 30): number {
    this.gcExpired();
    const nowSec = Math.floor(Date.now() / 1000);
    const cutoffSec = nowSec - maxIdleDays * 86400;
    const activeClientIds = new Set<string>();
    for (const t of this.accessTokens.values()) activeClientIds.add(t.clientId);
    for (const t of this.refreshTokens.values()) activeClientIds.add(t.clientId);

    let removed = 0;
    for (const [id, c] of this.clients) {
      if (this.config.oauthClientId && id === this.config.oauthClientId) continue;
      if (activeClientIds.has(id)) continue;
      const last = c.lastUsedAt ?? c.createdAt;
      if (last < cutoffSec) {
        this.clients.delete(id);
        removed += 1;
      }
    }
    if (removed > 0) {
      this.persistState();
    }
    return removed;
  }

  async verifyRequest(req: http.IncomingMessage): Promise<AuthVerificationResult> {
    if (this.mode === "none") {
      return { authorized: true, subject: "local-anonymous" };
    }

    if (this.mode === "bearer") {
      const auth = req.headers.authorization;
      if (!auth || !auth.startsWith("Bearer ")) {
        return { authorized: false, reason: "Missing Authorization: Bearer token." };
      }
      const supplied = auth.slice(7).trim();
      if (!timingSafeStringEqual(supplied, this.bearerToken)) {
        return { authorized: false, reason: "Invalid Bearer token." };
      }
      return { authorized: true, subject: "bearer-client" };
    }

    if (this.mode === "oauth") {
      this.gcExpired();
      const auth = req.headers.authorization;
      if (!auth || !auth.startsWith("Bearer ")) {
        return { authorized: false, reason: "Missing OAuth Bearer access token." };
      }
      const token = auth.slice(7).trim();
      const record = this.accessTokens.get(token);
      if (!record || record.expiresAt < Date.now()) {
        this.accessTokens.delete(token);
        return { authorized: false, reason: "Invalid or expired OAuth access token." };
      }
      return { authorized: true, subject: record.clientId };
    }

    if (this.mode === "cloudflare-access") {
      return this.verifyCloudflareAccessJwt(req);
    }

    return { authorized: false, reason: "Unsupported auth mode." };
  }

  private async verifyCloudflareAccessJwt(req: http.IncomingMessage): Promise<AuthVerificationResult> {
    const cfHeader = req.headers["cf-access-jwt-assertion"];
    const authHeader = req.headers.authorization;
    const rawJwt =
      typeof cfHeader === "string" && cfHeader.trim()
        ? cfHeader.trim()
        : typeof authHeader === "string" && authHeader.startsWith("Bearer ")
          ? authHeader.slice(7).trim()
          : "";

    if (!rawJwt) {
      return { authorized: false, reason: "Missing Cf-Access-Jwt-Assertion or Bearer JWT header." };
    }

    const parts = rawJwt.split(".");
    if (parts.length !== 3) {
      return { authorized: false, reason: "Malformed JWT." };
    }

    let header: { alg?: string; kid?: string };
    let payload: { aud?: string | string[]; iss?: string; exp?: number; nbf?: number; email?: string; sub?: string };
    try {
      header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
      payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    } catch {
      return { authorized: false, reason: "Unable to decode JWT header/payload." };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
      return { authorized: false, reason: "Cloudflare Access JWT has expired." };
    }
    if (typeof payload.nbf === "number" && payload.nbf > nowSec + 60) {
      return { authorized: false, reason: "Cloudflare Access JWT is not yet valid." };
    }

    if (this.config.cfAccessAud) {
      const audList = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
      if (!audList.includes(this.config.cfAccessAud)) {
        return { authorized: false, reason: "Cloudflare Access JWT audience (AUD) mismatch." };
      }
    }

    if (this.config.cfTeamDomain) {
      const expectedIss = this.config.cfTeamDomain.startsWith("https://")
        ? this.config.cfTeamDomain.replace(/\/+$/, "")
        : `https://${this.config.cfTeamDomain.replace(/\/+$/, "")}`;
      if ((payload.iss ?? "").replace(/\/+$/, "") !== expectedIss) {
        return { authorized: false, reason: "Cloudflare Access JWT issuer mismatch." };
      }

      if (this.config.cfVerifySignature !== false) {
        const sigOk = await this.verifyJwtSignatureWithJwks(rawJwt, header.kid, `${expectedIss}/cdn-cgi/access/certs`);
        if (!sigOk) {
          return { authorized: false, reason: "Cloudflare Access JWT signature verification failed." };
        }
      }
    }

    return { authorized: true, subject: payload.email || payload.sub || "cloudflare-access-user" };
  }

  private async verifyJwtSignatureWithJwks(
    rawJwt: string,
    kid: string | undefined,
    certsUrl: string
  ): Promise<boolean> {
    try {
      let cached = this.jwksCache.get(certsUrl);
      if (!cached || Date.now() - cached.fetchedAt > 3600 * 1000) {
        const res = await fetch(certsUrl);
        if (!res.ok) return false;
        const data = (await res.json()) as { keys?: Array<Record<string, unknown>> };
        cached = { keys: data.keys ?? [], fetchedAt: Date.now() };
        this.jwksCache.set(certsUrl, cached);
      }

      const [h, p, s] = rawJwt.split(".");
      const signingInput = Buffer.from(`${h}.${p}`, "utf8");
      const signature = Buffer.from(s, "base64url");
      const candidates = kid ? cached.keys.filter((k) => k.kid === kid) : cached.keys;

      for (const jwk of candidates) {
        try {
          const keyObj = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: "jwk" });
          if (crypto.verify("RSA-SHA256", signingInput, keyObj, signature)) {
            return true;
          }
        } catch {
          // try next key
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  private loadPersistedState(): void {
    if (!this.statePath || !fs.existsSync(this.statePath)) return;
    try {
      const raw = fs.readFileSync(this.statePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedOAuthState>;
      const now = Date.now();
      if (Array.isArray(parsed.clients)) {
        for (const c of parsed.clients) {
          if (c && typeof c.clientId === "string" && Array.isArray(c.redirectUris)) {
            this.clients.set(c.clientId, c);
          }
        }
      }
      if (Array.isArray(parsed.accessTokens)) {
        for (const t of parsed.accessTokens) {
          if (t && typeof t.token === "string" && typeof t.expiresAt === "number" && t.expiresAt > now) {
            this.accessTokens.set(t.token, t);
          }
        }
      }
      if (Array.isArray(parsed.refreshTokens)) {
        for (const t of parsed.refreshTokens) {
          if (t && typeof t.token === "string" && typeof t.expiresAt === "number" && t.expiresAt > now) {
            this.refreshTokens.set(t.token, t);
          }
        }
      }
    } catch {
      // Ignore corrupt/unreadable state file rather than blocking startup
    }
  }

  private persistState(): void {
    if (!this.statePath) return;
    try {
      this.gcExpired();
      const payload: PersistedOAuthState = {
        version: 1,
        clients: [...this.clients.values()],
        accessTokens: [...this.accessTokens.values()],
        refreshTokens: [...this.refreshTokens.values()],
      };
      writeFileAtomicSync(this.statePath, JSON.stringify(payload, null, 2), 0o600);
    } catch {
      // Best-effort persistence
    }
  }

  private gcExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.pendingForms) {
      if (v.expiresAt < now) this.pendingForms.delete(k);
    }
    for (const [k, v] of this.authCodes) {
      if (v.expiresAt < now) this.authCodes.delete(k);
    }
    for (const [k, v] of this.accessTokens) {
      if (v.expiresAt < now) this.accessTokens.delete(k);
    }
    for (const [k, v] of this.refreshTokens) {
      if (v.expiresAt < now) this.refreshTokens.delete(k);
    }
    for (const [k, v] of this.rotatedRefreshTokens) {
      if (v.graceUntil < now) this.rotatedRefreshTokens.delete(k);
    }
    for (const [k, v] of this.consentFailures) {
      if (v.lockedUntil > 0 && v.lockedUntil < now) this.consentFailures.delete(k);
    }
  }
}

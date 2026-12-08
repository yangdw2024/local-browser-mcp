import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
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

interface RegisteredClient {
  clientId: string;
  clientSecret?: string;
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
  createdAt: number;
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

interface PersistedOAuthState {
  version: 1;
  clients: RegisteredClient[];
  accessTokens: TokenRecord[];
  refreshTokens: TokenRecord[];
}

export class HttpAuthController {
  public readonly mode: HttpAuthConfig["mode"];
  public readonly oauthPasscode: string;
  public readonly bearerToken: string;
  public readonly statePath: string | null;
  private readonly allowedRedirectPrefixes: string[];
  private readonly clients = new Map<string, RegisteredClient>();
  private readonly pendingForms = new Map<string, PendingAuthForm>();
  private readonly authCodes = new Map<string, AuthorizationCodeRecord>();
  private readonly accessTokens = new Map<string, TokenRecord>();
  private readonly refreshTokens = new Map<string, TokenRecord>();
  private readonly jwksCache = new Map<string, JwksCacheEntry>();

  constructor(private readonly config: HttpAuthConfig) {
    this.mode = config.mode;
    this.oauthPasscode = config.oauthPasscode || crypto.randomBytes(12).toString("base64url");
    this.bearerToken = config.bearerToken || crypto.randomBytes(24).toString("base64url");
    this.statePath =
      config.mode === "oauth"
        ? config.oauthStatePath === "memory"
          ? null
          : config.oauthStatePath || getDefaultOAuthStatePath()
        : null;
    this.allowedRedirectPrefixes = [
      ...DEFAULT_ALLOWED_REDIRECT_PREFIXES,
      ...(config.allowedRedirectPrefixes ?? []),
    ];

    if (this.statePath) {
      this.loadPersistedState();
    }

    // Pre-register optional manual OAuth client (for Gemini "Additional settings -> Show more")
    if (config.oauthClientId) {
      this.clients.set(config.oauthClientId, {
        clientId: config.oauthClientId,
        clientSecret: config.oauthClientSecret,
        clientName: "Manual OAuth Client",
        redirectUris: [...this.allowedRedirectPrefixes],
        tokenEndpointAuthMethod: config.oauthClientSecret ? "client_secret_post" : "none",
        createdAt: Date.now(),
      });
    }
  }

  resolveIssuer(req: http.IncomingMessage): string {
    if (this.config.publicUrl) {
      return this.config.publicUrl.replace(/\/+$/, "");
    }
    const xfProto = typeof req.headers["x-forwarded-proto"] === "string"
      ? req.headers["x-forwarded-proto"].split(",")[0].trim()
      : undefined;
    const xfHost = typeof req.headers["x-forwarded-host"] === "string"
      ? req.headers["x-forwarded-host"].split(",")[0].trim()
      : undefined;
    const proto = xfProto || "http";
    const host = xfHost || req.headers.host || "127.0.0.1:8765";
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
        ? `Bearer realm="local-browser-mcp", resource_metadata="${issuer}/.well-known/oauth-protected-resource${resourcePath}"`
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

    // RFC 9728: OAuth Protected Resource Metadata
    if (
      req.method === "GET" &&
      (p === "/.well-known/oauth-protected-resource" ||
        p.startsWith("/.well-known/oauth-protected-resource/"))
    ) {
      const issuer = this.resolveIssuer(req);
      const resourcePath =
        p === "/.well-known/oauth-protected-resource"
          ? "/mcp"
          : p.slice("/.well-known/oauth-protected-resource".length);
      sendJson(res, 200, {
        resource: `${issuer}${resourcePath}`,
        authorization_servers: [issuer],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp:read", "mcp:write"],
      });
      return true;
    }

    // RFC 8414: OAuth 2.0 Authorization Server Metadata (root, path-inserted, and OpenID discovery aliases)
    if (
      req.method === "GET" &&
      (p === "/.well-known/oauth-authorization-server" ||
        p.startsWith("/.well-known/oauth-authorization-server/") ||
        p === "/.well-known/openid-configuration" ||
        p.startsWith("/.well-known/openid-configuration/"))
    ) {
      const issuer = this.resolveIssuer(req);
      sendJson(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        registration_endpoint: `${issuer}/oauth/register`,
        revocation_endpoint: `${issuer}/oauth/revoke`,
        response_types_supported: ["code"],
        response_modes_supported: ["query"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
        scopes_supported: ["mcp:read", "mcp:write"],
        authorization_response_iss_parameter_supported: true,
      });
      return true;
    }

    // RFC 7591: Dynamic Client Registration
    if (req.method === "POST" && p === "/oauth/register") {
      await this.handleRegister(req, res);
      return true;
    }

    // OAuth 2.1 Authorization Endpoint
    if (p === "/oauth/authorize" && req.method === "GET") {
      this.handleAuthorizeGet(res, url);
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

  private handleAuthorizeGet(res: http.ServerResponse, url: URL): void {
    const responseType = url.searchParams.get("response_type");
    const clientId = url.searchParams.get("client_id") ?? "";
    const redirectUri = url.searchParams.get("redirect_uri") ?? "";
    const state = url.searchParams.get("state") ?? undefined;
    const scope = url.searchParams.get("scope") ?? "mcp:read mcp:write";
    const codeChallenge = url.searchParams.get("code_challenge") ?? "";
    const codeChallengeMethod = url.searchParams.get("code_challenge_method") ?? "";

    const client = this.clients.get(clientId);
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

    const supplied = body.passcode ?? "";
    if (!timingSafeStringEqual(supplied, this.oauthPasscode)) {
      sendJson(res, 403, { error: "access_denied", error_description: "Invalid local passcode." });
      return;
    }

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

    const client = this.clients.get(clientId);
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
      const record = this.refreshTokens.get(refresh);
      if (!record || record.expiresAt < Date.now() || record.clientId !== clientId) {
        this.refreshTokens.delete(refresh);
        sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid or expired refresh_token." });
        return;
      }
      // Rotate refresh token
      this.refreshTokens.delete(refresh);
      const issued = this.issueTokens(clientId, record.scope);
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

  private issueTokens(clientId: string, scope: string) {
    const accessToken = `lbm_at_${crypto.randomBytes(28).toString("base64url")}`;
    const refreshToken = `lbm_rt_${crypto.randomBytes(28).toString("base64url")}`;
    const expiresIn = 3600;
    const now = Date.now();

    this.accessTokens.set(accessToken, {
      token: accessToken,
      clientId,
      scope,
      expiresAt: now + expiresIn * 1000,
    });
    this.refreshTokens.set(refreshToken, {
      token: refreshToken,
      clientId,
      scope,
      expiresAt: now + 30 * 24 * 3600 * 1000,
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
      const dir = path.dirname(this.statePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.statePath}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, this.statePath);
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
  }
}

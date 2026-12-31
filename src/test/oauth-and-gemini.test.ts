import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computePkceS256,
  createDefaultConfig,
  isRedirectUriAllowed,
  isCimdClientId,
  isPrivateOrReservedIp,
  validateCimdUrl,
  fetchAndValidateCimdDocument,
  DEFAULT_ALLOWED_REDIRECT_PREFIXES,
  resolveAllowedRedirectPrefixes,
  startHttpServer,
  startMcpGateway,
  SERVER_INSTRUCTIONS,
} from "../index.js";

function extractSseJson(bodyText: string): Record<string, unknown> {
  const dataLines = bodyText
    .split(/\r?\n/)
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  const raw = dataLines.length > 0 ? dataLines[dataLines.length - 1] : bodyText.trim();
  return JSON.parse(raw) as Record<string, unknown>;
}

test("redirect URI allowlist accepts Google Gemini & localhost and blocks untrusted origins", () => {
  assert.equal(
    isRedirectUriAllowed("https://oauth-redirect.googleusercontent.com/r/gemini-app-123", DEFAULT_ALLOWED_REDIRECT_PREFIXES),
    true
  );
  assert.equal(
    isRedirectUriAllowed("https://oauth-redirect-sandbox.googleusercontent.com/a/test", DEFAULT_ALLOWED_REDIRECT_PREFIXES),
    true
  );
  assert.equal(
    isRedirectUriAllowed("http://127.0.0.1:6274/oauth/callback", DEFAULT_ALLOWED_REDIRECT_PREFIXES),
    true
  );
  assert.equal(
    isRedirectUriAllowed("https://evil.example.com/callback", DEFAULT_ALLOWED_REDIRECT_PREFIXES),
    false
  );
  assert.equal(
    isRedirectUriAllowed("javascript:alert(1)", DEFAULT_ALLOWED_REDIRECT_PREFIXES),
    false
  );

  const multiPlatform = [
    ...DEFAULT_ALLOWED_REDIRECT_PREFIXES,
    ...resolveAllowedRedirectPrefixes({ clients: ["chatgpt", "claude"] }),
  ];
  assert.equal(isRedirectUriAllowed("https://chatgpt.com/connector_platform_oauth_redirect", multiPlatform), true);
  assert.equal(isRedirectUriAllowed("https://chatgpt.com/connector/oauth/cb_12345", multiPlatform), true);
  assert.equal(isRedirectUriAllowed("https://claude.ai/api/mcp/auth_callback", multiPlatform), true);
  assert.equal(isRedirectUriAllowed("https://evil.example.com/callback", multiPlatform), false);
});

test("refuses unauthenticated non-loopback HTTP bind", async () => {
  const cfg = createDefaultConfig({
    host: "0.0.0.0",
    port: 0,
    httpAuth: { mode: "none" },
  });
  await assert.rejects(() => startHttpServer(cfg), /Refusing to bind unauthenticated/i);
});

test("stateless Streamable HTTP + OAuth 2.1 (DCR + PKCE S256) + Tool Annotations + instructions", async () => {
  const passcode = "test-passcode-9988";
  const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-oauth-state-"));
  const statePath = path.join(tmpStateDir, "oauth-state.json");
  const handle = await startHttpServer(
    createDefaultConfig({
      host: "127.0.0.1",
      port: 0,
      stateless: true,
      remoteHttp: true,
      httpAuth: {
        mode: "oauth",
        oauthPasscode: passcode,
        oauthStatePath: statePath,
      },
    })
  );

  try {
    // 1. RFC 8414 & RFC 9728 discovery metadata
    const asMetaRes = await fetch(`${handle.url}/.well-known/oauth-authorization-server`);
    assert.equal(asMetaRes.status, 200);
    const asMeta = (await asMetaRes.json()) as Record<string, unknown>;
    assert.equal(asMeta.issuer, handle.url);
    assert.deepEqual(asMeta.code_challenge_methods_supported, ["S256"]);

    const prMetaRes = await fetch(`${handle.url}/.well-known/oauth-protected-resource`);
    assert.equal(prMetaRes.status, 200);
    assert.equal(prMetaRes.headers.get("access-control-allow-origin"), "*");
    const prMeta = (await prMetaRes.json()) as { authorization_servers: string[] };
    assert.deepEqual(prMeta.authorization_servers, [handle.url]);

    const prHeadRes = await fetch(`${handle.url}/.well-known/oauth-protected-resource/agent/mcp`, {
      method: "HEAD",
    });
    assert.equal(prHeadRes.status, 200);
    assert.equal(prHeadRes.headers.get("access-control-allow-origin"), "*");

    const asHeadRes = await fetch(`${handle.url}/.well-known/oauth-authorization-server`, {
      method: "HEAD",
    });
    assert.equal(asHeadRes.status, 200);
    assert.equal(asHeadRes.headers.get("access-control-allow-origin"), "*");

    const asOptionsRes = await fetch(`${handle.url}/.well-known/oauth-authorization-server`, {
      method: "OPTIONS",
    });
    assert.equal(asOptionsRes.status, 204);
    assert.equal(asOptionsRes.headers.get("access-control-allow-origin"), "*");

    // 2. Unauthenticated POST /mcp returns 401 with WWW-Authenticate
    const unauthRes = await fetch(handle.mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    assert.equal(unauthRes.status, 401);
    const wwwAuth = unauthRes.headers.get("www-authenticate") ?? "";
    assert.match(wwwAuth, /resource_metadata=/);

    // 3. DCR rejects untrusted redirect URI
    const badReg = await fetch(`${handle.url}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Evil Client",
        redirect_uris: ["https://attacker.example/cb"],
      }),
    });
    assert.equal(badReg.status, 400);

    // 4. DCR accepts Google Gemini redirect URI
    const redirectUri = "https://oauth-redirect.googleusercontent.com/r/gemini-devmode";
    const regRes = await fetch(`${handle.url}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Gemini Connected App",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
      }),
    });
    assert.equal(regRes.status, 201);
    const client = (await regRes.json()) as { client_id: string };
    assert.ok(client.client_id.startsWith("lbm_"));

    // 5. Authorize GET + POST with PKCE S256
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = computePkceS256(verifier);

    const authGetUrl = new URL(`${handle.url}/oauth/authorize`);
    authGetUrl.searchParams.set("response_type", "code");
    authGetUrl.searchParams.set("client_id", client.client_id);
    authGetUrl.searchParams.set("redirect_uri", redirectUri);
    authGetUrl.searchParams.set("code_challenge", challenge);
    authGetUrl.searchParams.set("code_challenge_method", "S256");
    authGetUrl.searchParams.set("state", "xyz123");

    const authPage = await fetch(authGetUrl);
    assert.equal(authPage.status, 200);
    const html = await authPage.text();
    const tokenMatch = html.match(/name="form_token"\s+value="([^"]+)"/);
    assert.ok(tokenMatch, "expected hidden form_token in consent HTML");
    const formToken = tokenMatch[1];

    // Wrong passcode rejected with 403
    const badConsent = await fetch(`${handle.url}/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ form_token: formToken, passcode: "wrong", decision: "approve" }),
      redirect: "manual",
    });
    assert.equal(badConsent.status, 403);

    // Valid passcode issues 302 redirect with auth code
    const consentRes = await fetch(`${handle.url}/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ form_token: formToken, passcode, decision: "approve" }),
      redirect: "manual",
    });
    assert.equal(consentRes.status, 302);
    const location = consentRes.headers.get("location");
    assert.ok(location);
    const redirected = new URL(location);
    const code = redirected.searchParams.get("code");
    assert.ok(code);
    assert.equal(redirected.searchParams.get("state"), "xyz123");

    // 6a. Tampered PKCE verifier must fail with 400 (and consumes single-use code!)
    const badVerifierRes = await fetch(`${handle.url}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code,
        code_verifier: "tampered-verifier-value",
      }),
    });
    assert.equal(badVerifierRes.status, 400);

    // Re-issue a fresh code to test valid PKCE exchange
    const authPage2 = await fetch(authGetUrl);
    const html2 = await authPage2.text();
    const formToken2 = html2.match(/name="form_token"\s+value="([^"]+)"/)![1];
    const consentRes2 = await fetch(`${handle.url}/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ form_token: formToken2, passcode, decision: "approve" }),
      redirect: "manual",
    });
    const code2 = new URL(consentRes2.headers.get("location")!).searchParams.get("code")!;

    // 6b. Exchange fresh code with valid PKCE verifier
    const tokenRes = await fetch(`${handle.url}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code: code2,
        code_verifier: verifier,
      }),
    });
    assert.equal(tokenRes.status, 200);
    const tokens = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
    };
    assert.equal(tokens.token_type, "Bearer");
    assert.ok(tokens.access_token.startsWith("lbm_at_"));
    assert.ok(tokens.refresh_token.startsWith("lbm_rt_"));

    // 7. Stateless GET /mcp returns 405 Method Not Allowed
    const getMcp = await fetch(handle.mcpUrl, {
      method: "GET",
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(getMcp.status, 405);

    // 8. Authenticated initialize returns SERVER_INSTRUCTIONS
    const initRes = await fetch(handle.mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "gemini-test", version: "1.0.0" },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const initPayload = extractSseJson(await initRes.text()) as {
      result: { instructions?: string };
    };
    assert.equal(initPayload.result.instructions, SERVER_INSTRUCTIONS);

    // 9. Authenticated stateless tools/list (no mcp-session-id!) verifies annotations
    const listRes = await fetch(handle.mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    assert.equal(listRes.status, 200);
    const listPayload = extractSseJson(await listRes.text()) as {
      result: {
        tools: Array<{
          name: string;
          annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
        }>;
      };
    };
    const byName = new Map(listPayload.result.tools.map((t) => [t.name, t]));
    assert.equal(byName.size, 21);
    assert.equal(byName.get("browser_status")?.annotations?.readOnlyHint, true);
    assert.equal(byName.get("browser_status")?.annotations?.destructiveHint, false);
    assert.equal(byName.get("browser_extract_text")?.annotations?.readOnlyHint, true);
    assert.equal(byName.get("browser_click")?.annotations?.readOnlyHint, false);
    assert.equal(byName.get("browser_click")?.annotations?.destructiveHint, true);
    assert.equal(byName.get("browser_evaluate")?.annotations?.destructiveHint, true);
    assert.equal(byName.get("browser_download")?.annotations?.destructiveHint, true);

    // 10. Refresh token rotation works & persists across server restart
    const refreshRes = await fetch(`${handle.url}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: tokens.refresh_token,
      }),
    });
    assert.equal(refreshRes.status, 200);
    const refreshed = (await refreshRes.json()) as { access_token: string };
    assert.ok(refreshed.access_token && refreshed.access_token !== tokens.access_token);

    // 11. Restart server with same oauthStatePath -> refreshed access_token still works
    await handle.close();
    const handle2 = await startHttpServer(
      createDefaultConfig({
        host: "127.0.0.1",
        port: 0,
        stateless: true,
        remoteHttp: true,
        httpAuth: {
          mode: "oauth",
          oauthPasscode: passcode,
          oauthStatePath: statePath,
        },
      })
    );
    try {
      const afterRestart = await fetch(handle2.mcpUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${refreshed.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list", params: {} }),
      });
      assert.equal(afterRestart.status, 200);
    } finally {
      await handle2.close();
    }
  } finally {
    await handle.close().catch(() => {});
    fs.rmSync(tmpStateDir, { recursive: true, force: true });
  }
});

test("Cloudflare Access JWT verification validates aud, iss, and expiry", async () => {
  const handle = await startHttpServer(
    createDefaultConfig({
      host: "127.0.0.1",
      port: 0,
      stateless: true,
      httpAuth: {
        mode: "cloudflare-access",
        cfAccessAud: "aud-test-12345",
        cfTeamDomain: "myteam.cloudflareaccess.com",
        cfVerifySignature: false,
      },
    })
  );

  const makeJwt = (payload: Record<string, unknown>) => {
    const h = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return `${h}.${p}.sig`;
  };

  try {
    const now = Math.floor(Date.now() / 1000);
    const goodJwt = makeJwt({
      aud: ["aud-test-12345"],
      iss: "https://myteam.cloudflareaccess.com",
      exp: now + 300,
      email: "researcher@university.edu",
    });
    const wrongAudJwt = makeJwt({
      aud: ["other-aud"],
      iss: "https://myteam.cloudflareaccess.com",
      exp: now + 300,
    });
    const expiredJwt = makeJwt({
      aud: ["aud-test-12345"],
      iss: "https://myteam.cloudflareaccess.com",
      exp: now - 10,
    });

    const sendList = (jwt?: string) =>
      fetch(handle.mcpUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(jwt ? { "cf-access-jwt-assertion": jwt } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });

    assert.equal((await sendList()).status, 401);
    assert.equal((await sendList(wrongAudJwt)).status, 401);
    assert.equal((await sendList(expiredJwt)).status, 401);
    assert.equal((await sendList(goodJwt)).status, 200);
  } finally {
    await handle.close();
  }
});

test("Multi-MCP Path-Routed Gateway routes /browser/mcp and downstream stdio /echo/mcp under shared auth", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-gw-"));
  const mockServerScript = path.join(tmpDir, "echo-mcp.mjs");
  const sdkServerUrl = new URL("../../node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js", import.meta.url).href;
  const sdkStdioUrl = new URL("../../node_modules/@modelcontextprotocol/sdk/dist/esm/server/stdio.js", import.meta.url).href;

  fs.writeFileSync(
    mockServerScript,
    `import { McpServer } from ${JSON.stringify(sdkServerUrl)};
import { StdioServerTransport } from ${JSON.stringify(sdkStdioUrl)};
const s = new McpServer({ name: "echo-upstream", version: "1.0.0" });
s.registerTool("echo_ping", {
  description: "Returns pong",
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async () => ({ content: [{ type: "text", text: "pong-from-upstream" }] }));
await s.connect(new StdioServerTransport());
`,
    "utf8"
  );

  const gw = await startMcpGateway({
    port: 0,
    host: "127.0.0.1",
    mountBrowser: true,
    auth: { mode: "bearer", bearerToken: "gw-secret-token" },
    upstreams: [
      {
        route: "echo",
        name: "Echo Upstream",
        command: process.execPath,
        args: [mockServerScript],
      },
    ],
  });

  try {
    // Health lists mounted routes
    const health = (await fetch(`${gw.url}/health`).then((r) => r.json())) as { routes: string[] };
    assert.ok(health.routes.includes("/browser/mcp"));
    assert.ok(health.routes.includes("/echo/mcp"));

    // Unauthenticated rejected
    const unauth = await fetch(`${gw.url}/echo/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    assert.equal(unauth.status, 401);

    // /browser/mcp serves built-in browser tools
    const browserRes = await fetch(`${gw.url}/browser/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer gw-secret-token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    assert.equal(browserRes.status, 200);
    const browserPayload = extractSseJson(await browserRes.text()) as { result: { tools: Array<{ name: string }> } };
    assert.equal(browserPayload.result.tools.length, 21);

    // /echo/mcp proxies tools/list and tools/call to downstream stdio MCP
    const echoListRes = await fetch(`${gw.url}/echo/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer gw-secret-token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    assert.equal(echoListRes.status, 200);
    const echoList = extractSseJson(await echoListRes.text()) as {
      result: { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> };
    };
    assert.equal(echoList.result.tools.length, 1);
    assert.equal(echoList.result.tools[0].name, "echo_ping");
    assert.equal(echoList.result.tools[0].annotations?.readOnlyHint, true);

    const echoCallRes = await fetch(`${gw.url}/echo/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer gw-secret-token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "echo_ping", arguments: {} },
      }),
    });
    assert.equal(echoCallRes.status, 200);
    const echoCall = extractSseJson(await echoCallRes.text()) as {
      result: { content: Array<{ text: string }> };
    };
    assert.equal(echoCall.result.content[0].text, "pong-from-upstream");
  } finally {
    await gw.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("OAuth 2.1 v0.13.0: idempotent refresh grace window, brute-force lockout, loopback /_admin/*, route toggle & kill switch", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-v013-gw-"));
  const statePath = path.join(tmpDir, "oauth-state.json");
  const secretPath = path.join(tmpDir, "gateway-secret.json");
  const auditPath = path.join(tmpDir, "audit.jsonl");

  const gw = await startMcpGateway({
    host: "127.0.0.1",
    port: 0,
    mountBrowser: true,
    mountAgent: true,
    agentWorkspace: tmpDir,
    auditLogPath: auditPath,
    auth: {
      mode: "oauth",
      oauthPasscode: "initial-pass-013",
      oauthStatePath: statePath,
      oauthSecretPath: secretPath,
      accessTokenTtlSec: 43200,
      refreshGraceSec: 120,
      maxConsentFailures: 3,
      lockoutWindowSec: 60,
    },
    upstreams: [],
  });

  try {
    // 1. Dynamic client registration
    const regRes = await fetch(`${gw.url}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Gemini Stability Test",
        redirect_uris: ["http://127.0.0.1:6274/cb"],
        token_endpoint_auth_method: "none",
      }),
    });
    assert.equal(regRes.status, 201);
    const { client_id: clientId } = (await regRes.json()) as { client_id: string };

    // 2. PKCE authorize + brute-force lockout on 3rd wrong passcode
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = computePkceS256(verifier);
    const authGet = await fetch(
      `${gw.url}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent("http://127.0.0.1:6274/cb")}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256&state=s1`
    );
    assert.equal(authGet.status, 200);
    const html = await authGet.text();
    const formTokenMatch = /name="form_token"\s+value="([^"]+)"/.exec(html);
    assert.ok(formTokenMatch);
    const formToken = formTokenMatch[1];

    const bad1 = await fetch(`${gw.url}/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ form_token: formToken, passcode: "wrong-1", decision: "approve" }),
    });
    assert.equal(bad1.status, 403);
    const bad2 = await fetch(`${gw.url}/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ form_token: formToken, passcode: "wrong-2", decision: "approve" }),
    });
    assert.equal(bad2.status, 403);
    const bad3 = await fetch(`${gw.url}/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ form_token: formToken, passcode: "wrong-3", decision: "approve" }),
    });
    assert.equal(bad3.status, 429);

    // Rotate passcode via loopback /_admin/* (clears lockout)
    // First confirm /_admin/* rejects proxied requests (X-Forwarded-For) with 404
    const forgedProxy = await fetch(`${gw.url}/_admin/status`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-gateway-admin-token": gw.adminToken,
        "x-forwarded-for": "1.2.3.4",
      },
      body: "{}",
    });
    assert.equal(forgedProxy.status, 404);

    // Reject missing admin token with 401
    const unauthAdmin = await fetch(`${gw.url}/_admin/status`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(unauthAdmin.status, 401);

    const rotRes = await fetch(`${gw.url}/_admin/auth/rotate-passcode`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-admin-token": gw.adminToken },
      body: JSON.stringify({ newPasscode: "rotated-pass-013", revokeExisting: false }),
    });
    assert.equal(rotRes.status, 200);

    // 3. Complete valid authorize with rotated passcode
    const goodAuth = await fetch(`${gw.url}/oauth/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ form_token: formToken, passcode: "rotated-pass-013", decision: "approve" }),
    });
    assert.equal(goodAuth.status, 302);
    const loc = new URL(goodAuth.headers.get("location") ?? "");
    const code = loc.searchParams.get("code") ?? "";
    assert.ok(code);

    const tokRes = await fetch(`${gw.url}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "http://127.0.0.1:6274/cb",
        code,
        code_verifier: verifier,
      }),
    });
    assert.equal(tokRes.status, 200);
    const tok1 = (await tokRes.json()) as { access_token: string; refresh_token: string; expires_in: number };
    assert.equal(tok1.expires_in, 43200);

    // 4. Refresh token rotation + idempotent replay within 120s grace window!
    const ref1 = await fetch(`${gw.url}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: tok1.refresh_token,
      }),
    });
    assert.equal(ref1.status, 200);
    const tok2 = (await ref1.json()) as { access_token: string; refresh_token: string };
    assert.notEqual(tok2.refresh_token, tok1.refresh_token);

    // Replaying tok1.refresh_token within 120s MUST succeed idempotently instead of returning 400!
    const refRetry = await fetch(`${gw.url}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: tok1.refresh_token,
      }),
    });
    assert.equal(refRetry.status, 200);
    const tok2Retry = (await refRetry.json()) as { access_token: string; refresh_token: string };
    assert.equal(tok2Retry.access_token, tok2.access_token);
    assert.equal(tok2Retry.refresh_token, tok2.refresh_token);

    // 5. Per-route hot toggle: disable /agent/mcp -> 503, re-enable -> 200
    const offRes = await fetch(`${gw.url}/_admin/route/toggle`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-admin-token": gw.adminToken },
      body: JSON.stringify({ route: "/agent/mcp", enabled: false }),
    });
    assert.equal(offRes.status, 200);

    const blockedCall = await fetch(`${gw.url}/agent/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${tok2.access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    assert.equal(blockedCall.status, 503);

    await fetch(`${gw.url}/_admin/route/toggle`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-admin-token": gw.adminToken },
      body: JSON.stringify({ route: "/agent/mcp", enabled: true, leaseMinutes: 30 }),
    });

    const okCall = await fetch(`${gw.url}/agent/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${tok2.access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    assert.equal(okCall.status, 200);

    // 6. Kill Switch revokes tokens and blocks all routes
    const killRes = await fetch(`${gw.url}/_admin/kill-switch`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-admin-token": gw.adminToken },
      body: JSON.stringify({ active: true }),
    });
    assert.equal(killRes.status, 200);

    const postKillCall = await fetch(`${gw.url}/agent/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${tok2.access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }),
    });
    assert.equal(postKillCall.status, 401);

    // 7. Audit stream captured events
    const auditRes = await fetch(`${gw.url}/_admin/audit/recent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-admin-token": gw.adminToken },
      body: JSON.stringify({ limit: 20 }),
    });
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as { events: Array<{ route: string; outcome: string }> };
    assert.ok(auditJson.events.length >= 3);
  } finally {
    await gw.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CIMD metadata advertisement, 401 scope challenge, SSRF checks, and DCR compatibility", async () => {
  // 1. Unit checks for CIMD URL & SSRF validators
  assert.equal(isCimdClientId("https://chatgpt.com/oauth/client.json"), true);
  assert.equal(isCimdClientId("http://chatgpt.com/oauth/client.json"), false);
  assert.equal(isCimdClientId("https://chatgpt.com/"), false);
  assert.equal(isCimdClientId("https://user:pass@chatgpt.com/client.json"), false);
  assert.equal(isCimdClientId("https://chatgpt.com/client.json#frag"), false);
  assert.equal(isCimdClientId("lbm_not_a_url"), false);

  assert.equal(isPrivateOrReservedIp("127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("10.0.0.5"), true);
  assert.equal(isPrivateOrReservedIp("172.16.0.1"), true);
  assert.equal(isPrivateOrReservedIp("192.168.1.1"), true);
  assert.equal(isPrivateOrReservedIp("169.254.169.254"), true);
  assert.equal(isPrivateOrReservedIp("100.64.0.1"), true);
  assert.equal(isPrivateOrReservedIp("::1"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("fe80::1"), true);
  assert.equal(isPrivateOrReservedIp("93.184.216.34"), false);

  assert.throws(() => validateCimdUrl("https://localhost/client.json"));
  assert.throws(() => validateCimdUrl("https://127.0.0.1/client.json"));
  assert.throws(() => validateCimdUrl("https://169.254.169.254/latest/meta-data"));

  // 2. DNS SSRF rejection
  await assert.rejects(
    () =>
      fetchAndValidateCimdDocument("https://evil.example.com/client.json", {
        lookupFn: async () => [{ address: "10.0.0.1" }],
        fetchFn: async () => {
          throw new Error("fetch must not be called on private IP");
        },
      }),
    /private\/reserved/i
  );

  // 3. client_id mismatch rejection
  await assert.rejects(
    () =>
      fetchAndValidateCimdDocument("https://chatgpt.com/oauth/client.json", {
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              client_id: "https://other.example.com/client.json",
              redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          ),
      }),
    /exactly match/i
  );

  // 4. Size cap rejection
  await assert.rejects(
    () =>
      fetchAndValidateCimdDocument("https://chatgpt.com/oauth/client.json", {
        maxBytes: 32,
        fetchFn: async () =>
          new Response("x".repeat(64), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      }),
    /maximum allowed size/i
  );

  // 5. Valid CIMD document with private_key_jwt
  const cimdClient = await fetchAndValidateCimdDocument("https://chatgpt.com/oauth/client.json", {
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          client_id: "https://chatgpt.com/oauth/client.json",
          client_name: "ChatGPT CIMD",
          redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
          token_endpoint_auth_method: "private_key_jwt",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
  });
  assert.equal(cimdClient.clientId, "https://chatgpt.com/oauth/client.json");
  assert.equal(cimdClient.clientName, "ChatGPT CIMD");
  assert.equal(cimdClient.tokenEndpointAuthMethod, "private_key_jwt");
  assert.equal(cimdClient.isCimd, true);

  // 6. Live server metadata, 401 WWW-Authenticate scope, and DCR 201 compatibility
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-cimd-"));
  const handle = await startHttpServer(
    createDefaultConfig({
      host: "127.0.0.1",
      port: 0,
      stateless: true,
      remoteHttp: true,
      httpAuth: {
        mode: "oauth",
        oauthPasscode: "cimd-test-pass-1234",
        oauthStatePath: path.join(tmpDir, "oauth-state.json"),
        allowedRedirectPrefixes: resolveAllowedRedirectPrefixes({ clients: ["chatgpt"] }),
      },
    })
  );

  try {
    for (const metaPath of [
      "/.well-known/oauth-authorization-server",
      "/.well-known/openid-configuration",
    ]) {
      const res = await fetch(`${handle.url}${metaPath}`);
      assert.equal(res.status, 200);
      const meta = (await res.json()) as Record<string, unknown>;
      assert.equal(meta.client_id_metadata_document_supported, true);
      assert.ok(
        Array.isArray(meta.token_endpoint_auth_methods_supported) &&
          meta.token_endpoint_auth_methods_supported.includes("private_key_jwt")
      );
    }

    const unauthRes = await fetch(`${handle.url}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    assert.equal(unauthRes.status, 401);
    const wwwAuth = unauthRes.headers.get("www-authenticate") ?? "";
    assert.match(wwwAuth, /scope="mcp:read mcp:write"/);

    // DCR still works (201 Created)
    const regRes = await fetch(`${handle.url}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "ChatGPT",
        redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
        token_endpoint_auth_method: "none",
      }),
    });
    assert.equal(regRes.status, 201);
  } finally {
    await handle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

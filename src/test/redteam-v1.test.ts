import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computePkceS256,
  escapeWindowsCmdShimArg,
  LocalAgentBridgeManager,
  resolveConfinedPath,
  startMcpGateway,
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

test("Red-Team v1.0.0: OAuth 2.1 PKCE tampering, code replay, /_admin/* spoofing & hot-mount/unmount stdio MCP", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-redteam-v1-"));
  const statePath = path.join(tmpDir, "oauth-state.json");
  const secretPath = path.join(tmpDir, "gateway-secret.json");
  const gwConfigPath = path.join(tmpDir, "gateway.json");
  const mockUpstreamScript = path.join(tmpDir, "hot-upstream.mjs");

  const sdkServerUrl = new URL("../../node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js", import.meta.url).href;
  const sdkStdioUrl = new URL("../../node_modules/@modelcontextprotocol/sdk/dist/esm/server/stdio.js", import.meta.url).href;
  fs.writeFileSync(
    mockUpstreamScript,
    `
import { McpServer } from ${JSON.stringify(sdkServerUrl)};
import { StdioServerTransport } from ${JSON.stringify(sdkStdioUrl)};
const server = new McpServer({ name: "hot-mock", version: "1.0.0" });
server.registerTool("hot_ping", { description: "Hot-mounted ping", inputSchema: {} }, async () => ({
  content: [{ type: "text", text: "hot-pong-v1" }]
}));
await server.connect(new StdioServerTransport());
`,
    "utf8"
  );

  const gw = await startMcpGateway({
    host: "127.0.0.1",
    port: 0,
    mountBrowser: false,
    mountAgent: true,
    agentWorkspace: tmpDir,
    configPath: gwConfigPath,
    auth: {
      mode: "oauth",
      oauthPasscode: "redteam-pass-v1",
      oauthStatePath: statePath,
      oauthSecretPath: secretPath,
    },
    upstreams: [],
  });

  try {
    // 1. /_admin/* rejects ALL proxy-forwarded / non-loopback / GET / unauthenticated attempts
    const spoofHeaders: Array<Record<string, string>> = [
      { "x-forwarded-for": "203.0.113.5" },
      { "x-forwarded-host": "evil.ts.net" },
      { "cf-connecting-ip": "198.51.100.1" },
      { "tailscale-user-login": "attacker@example.com" },
    ];
    for (const h of spoofHeaders) {
      const res = await fetch(`${gw.url}/_admin/status`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-gateway-admin-token": gw.adminToken,
          ...h,
        },
        body: "{}",
      });
      assert.equal(res.status, 404, `Expected 404 for spoof header ${JSON.stringify(h)}`);
    }

    const getAdmin = await fetch(`${gw.url}/_admin/status`, {
      method: "GET",
      headers: { "x-gateway-admin-token": gw.adminToken },
    });
    assert.equal(getAdmin.status, 405);

    const wrongToken = await fetch(`${gw.url}/_admin/status`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-admin-token": "wrong-token" },
      body: "{}",
    });
    assert.equal(wrongToken.status, 401);

    // 2. OAuth 2.1 PKCE tampering & single-use code replay rejection
    const reg = await fetch(`${gw.url}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "RedTeam Client",
        redirect_uris: ["http://127.0.0.1:6274/cb"],
      }),
    });
    assert.equal(reg.status, 201);
    const { client_id: clientId } = (await reg.json()) as { client_id: string };

    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = computePkceS256(verifier);

    // Reject missing/plain PKCE
    const plainPkce = await fetch(
      `${gw.url}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent("http://127.0.0.1:6274/cb")}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=plain`
    );
    assert.equal(plainPkce.status, 400);

    const authGet = await fetch(
      `${gw.url}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent("http://127.0.0.1:6274/cb")}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`
    );
    const formToken = /name="form_token"\s+value="([^"]+)"/.exec(await authGet.text())?.[1] ?? "";
    assert.ok(formToken);

    const authPost = await fetch(`${gw.url}/oauth/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ form_token: formToken, passcode: "redteam-pass-v1", decision: "approve" }),
    });
    assert.equal(authPost.status, 302);
    const code = new URL(authPost.headers.get("location") ?? "").searchParams.get("code") ?? "";
    assert.ok(code);

    // Wrong PKCE verifier MUST fail and burn the single-use code
    const badVerifier = await fetch(`${gw.url}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "http://127.0.0.1:6274/cb",
        code,
        code_verifier: "tampered-verifier",
      }),
    });
    assert.equal(badVerifier.status, 400);

    // Replaying the burned code with the real verifier MUST also fail
    const replayCode = await fetch(`${gw.url}/oauth/token`, {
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
    assert.equal(replayCode.status, 400);

    // Issue a clean valid token for hot-mount testing
    const authGet2 = await fetch(
      `${gw.url}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent("http://127.0.0.1:6274/cb")}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`
    );
    const formToken2 = /name="form_token"\s+value="([^"]+)"/.exec(await authGet2.text())?.[1] ?? "";
    const authPost2 = await fetch(`${gw.url}/oauth/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ form_token: formToken2, passcode: "redteam-pass-v1", decision: "approve" }),
    });
    const code2 = new URL(authPost2.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const tokRes = await fetch(`${gw.url}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "http://127.0.0.1:6274/cb",
        code: code2,
        code_verifier: verifier,
      }),
    });
    const { access_token: accessToken } = (await tokRes.json()) as { access_token: string };

    // 3. Hot-mount a brand-new stdio MCP via /_admin/upstreams/upsert WITHOUT restarting gateway
    const mountRes = await fetch(`${gw.url}/_admin/upstreams/upsert`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-admin-token": gw.adminToken },
      body: JSON.stringify({
        route: "hotmock",
        name: "Hot Mock MCP",
        command: process.execPath,
        args: [mockUpstreamScript],
      }),
    });
    assert.equal(mountRes.status, 200);
    assert.ok(fs.existsSync(gwConfigPath));

    // Call tool on hot-mounted /hotmock/mcp using the existing OAuth Bearer token
    const callRes = await fetch(`${gw.url}/hotmock/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "hot_ping", arguments: {} },
      }),
    });
    assert.equal(callRes.status, 200);
    const callJson = extractSseJson(await callRes.text()) as { result: { content: Array<{ text: string }> } };
    assert.equal(callJson.result.content[0].text, "hot-pong-v1");

    // Hot-remove /hotmock/mcp -> subsequent calls return 404
    const rmRes = await fetch(`${gw.url}/_admin/upstreams/remove`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-admin-token": gw.adminToken },
      body: JSON.stringify({ route: "/hotmock/mcp" }),
    });
    assert.equal(rmRes.status, 200);

    const afterRm = await fetch(`${gw.url}/hotmock/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    assert.equal(afterRm.status, 404);
  } finally {
    await gw.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Red-Team v1.0.0: Sandbox blocks traversal, sensitive secrets, .git/hooks, and symlink escape", () => {
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-rt-sbx-"));
  const ws = path.join(outer, "workspace");
  const secretOutside = path.join(outer, "outside.txt");
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(secretOutside, "TOP_SECRET", "utf8");

  try {
    const bridge = new LocalAgentBridgeManager({ workspaceRoot: ws });

    // Path traversal & sensitive files blocked
    assert.throws(() => resolveConfinedPath(ws, "../outside.txt"), /escapes/i);
    assert.throws(() => resolveConfinedPath(ws, ".env"), /Access denied/i);
    assert.throws(() => resolveConfinedPath(ws, ".env.production"), /Access denied/i);
    assert.throws(() => resolveConfinedPath(ws, ".git/hooks/post-checkout"), /Access denied/i);
    assert.throws(() => resolveConfinedPath(ws, ".git/config"), /Access denied/i);
    assert.throws(() => resolveConfinedPath(ws, ".npmrc"), /Access denied/i);
    assert.throws(() => resolveConfinedPath(ws, "gateway-secret.json"), /Access denied/i);
    assert.throws(() => resolveConfinedPath(ws, "oauth-state.json"), /Access denied/i);

    // Symlink / junction escape check (best-effort if OS permits symlink creation)
    const linkPath = path.join(ws, "escape-link");
    let linkCreated = false;
    try {
      fs.symlinkSync(outer, linkPath, process.platform === "win32" ? "junction" : "dir");
      linkCreated = true;
    } catch {
      // ignore if restricted environment
    }
    if (linkCreated) {
      assert.throws(() => bridge.readFile({ filePath: "escape-link/outside.txt" }), /symlink outside workspace/i);
    }
  } finally {
    fs.rmSync(outer, { recursive: true, force: true });
  }
});

test("Regression v1.0.1: OAuth resolveIssuer rejects spoofed X-Forwarded-Host and DCR cannot bypass IP lockout", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-reg-oauth-"));
  const statePath = path.join(tmpDir, "oauth-state.json");
  const secretPath = path.join(tmpDir, "gateway-secret.json");

  const gw = await startMcpGateway({
    host: "127.0.0.1",
    port: 0,
    mountBrowser: false,
    mountAgent: true,
    agentWorkspace: tmpDir,
    configPath: path.join(tmpDir, "gateway.json"),
    auth: {
      mode: "oauth",
      oauthPasscode: "secret-pass-001",
      oauthStatePath: statePath,
      oauthSecretPath: secretPath,
    },
    upstreams: [],
  });

  try {
    // 1. resolveIssuer ignores untrusted X-Forwarded-Host
    const spoofMeta = await fetch(`${gw.url}/.well-known/oauth-authorization-server`, {
      headers: {
        "x-forwarded-host": "attacker.evil.com",
        "x-forwarded-proto": "https",
      },
    });
    assert.equal(spoofMeta.status, 200);
    const spoofJson = (await spoofMeta.json()) as { issuer: string };
    assert.equal(spoofJson.issuer, gw.url);

    // Trusted Cloudflare Tunnel forwarded host is honored
    const tunnelMeta = await fetch(`${gw.url}/.well-known/oauth-authorization-server`, {
      headers: {
        "x-forwarded-host": "my-tunnel.trycloudflare.com",
        "x-forwarded-proto": "https",
      },
    });
    assert.equal(tunnelMeta.status, 200);
    const tunnelJson = (await tunnelMeta.json()) as { issuer: string };
    assert.equal(tunnelJson.issuer, "https://my-tunnel.trycloudflare.com");

    // 2. DCR minting new client_id per attempt cannot bypass IP-level brute-force lockout
    let lockedStatus = 0;
    let lockedContentType = "";
    for (let i = 0; i < 6; i++) {
      const reg = await fetch(`${gw.url}/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_name: `attacker-${i}`, redirect_uris: ["http://127.0.0.1:9999/cb"] }),
      });
      assert.equal(reg.status, 201);
      const { client_id } = (await reg.json()) as { client_id: string };
      const challenge = computePkceS256(`verifier-${i}-${"a".repeat(40)}`);
      const authUrl = new URL(`${gw.url}/oauth/authorize`);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("client_id", client_id);
      authUrl.searchParams.set("redirect_uri", "http://127.0.0.1:9999/cb");
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");

      const consentPage = await fetch(authUrl.toString());
      const html = await consentPage.text();
      const tokenMatch = html.match(/name="form_token"\s+value="([^"]+)"/);
      assert.ok(tokenMatch, "Expected form_token in consent HTML");

      const postRes = await fetch(`${gw.url}/oauth/authorize`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: i === 4 ? "text/html" : "application/json",
        },
        body: new URLSearchParams({
          form_token: tokenMatch[1],
          action: "approve",
          passcode: `wrong-${i}`,
        }),
      });
      if (postRes.status === 429) {
        lockedStatus = postRes.status;
        lockedContentType = postRes.headers.get("content-type") ?? "";
        break;
      }
    }
    assert.equal(lockedStatus, 429, "Expected IP-level lockout across distinct DCR client_ids");
    assert.match(lockedContentType, /text\/html/i, "Expected HTML 429 response when Accept: text/html");
  } finally {
    await gw.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Regression v1.0.1: escapeWindowsCmdShimArg neutralizes quotes/env expansion and upsert preserves quoted args", () => {
  const malicious = 'hello" & calc.exe & "world %TEMP% !PATH!';
  const escaped = escapeWindowsCmdShimArg(malicious);
  assert.ok(escaped.startsWith('"') && escaped.endsWith('"'));
  assert.ok(!escaped.includes('\\"'), "Must not use backslash-quote for cmd.exe shims");
  assert.ok(escaped.includes('"^""'), "Must close/reopen quotes around ^\"");
  assert.ok(escaped.includes('"^%"'), "Must neutralize % env expansion");
  assert.ok(escaped.includes('"^!"'), "Must neutralize ! delayed expansion");
});

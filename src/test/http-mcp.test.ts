import test from "node:test";
import assert from "node:assert/strict";
import { startHttpServer, startMcpGateway, createDefaultConfig } from "../index.js";
import { isHostAllowedForHttp } from "../transports.js";

test("Streamable HTTP MCP server defaults to bearer auth, rejects foreign Origin, and serves tools/list", async () => {
  const cfg = createDefaultConfig({ port: 0, host: "127.0.0.1" });
  assert.equal(cfg.httpAuth?.mode, "bearer");
  const handle = await startHttpServer(cfg);
  try {
    const health = (await fetch(`${handle.url}/health`).then((r) => r.json())) as {
      status: string;
      authMode: string;
    };
    assert.equal(health.status, "ok");
    assert.equal(health.authMode, "bearer");

    // Unauthenticated POST /mcp must return 401
    const unauthRes = await fetch(handle.mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: {} }),
    });
    assert.equal(unauthRes.status, 401);

    // Cross-origin POST /mcp must return 403 even with Bearer token
    const crossOriginRes = await fetch(handle.mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${handle.auth.bearerToken}`,
        origin: "https://evil.example.com",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: {} }),
    });
    assert.equal(crossOriginRes.status, 403);

    const initRes = await fetch(handle.mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${handle.auth.bearerToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "smoke-test", version: "1.0.0" },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const sid = initRes.headers.get("mcp-session-id");
    assert.ok(sid, "expected mcp-session-id header");
    await initRes.text();

    const listRes = await fetch(handle.mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${handle.auth.bearerToken}`,
        "mcp-session-id": sid,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    assert.equal(listRes.status, 200);
    const listText = await listRes.text();
    const names = [...listText.matchAll(/"name":"(browser_[^"]+)"/g)].map((m) => m[1]);
    assert.equal(names.length, 21, `expected 21 tools, got ${names.length}: ${names.join(", ")}`);
    assert.ok(names.includes("browser_download"));
    assert.ok(names.includes("browser_wait_for_human"));
    assert.ok(names.includes("browser_discover"));
    assert.ok(names.includes("browser_select"));
    assert.ok(names.includes("browser_launch_research"));
    assert.ok(names.includes("browser_extract_links"));
    assert.ok(names.includes("browser_gemini_ask"));
  } finally {
    await handle.close();
  }
});

test("MCP Gateway enforces Host/Origin checks and handles invalid JSON without crashing", async () => {
  const gw = await startMcpGateway({
    host: "127.0.0.1",
    port: 0,
    auth: { mode: "bearer", bearerToken: "test-gw-token" },
    mountBrowser: true,
    mountAgent: false,
    upstreams: [],
  });
  try {
    const baseUrl = gw.url;
    const badOrigin = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer test-gw-token",
        origin: "https://evil.example.com",
      },
      body: "{}",
    });
    assert.equal(badOrigin.status, 403);

    const badJson = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer test-gw-token",
      },
      body: "{not-json",
    });
    assert.equal(badJson.status, 400);
  } finally {
    await gw.close();
  }
});

test("isHostAllowedForHttp permits managed Cloudflare/Tailscale tunnel hosts in oauth mode but blocks arbitrary hosts", () => {
  const oauthCfg = { host: "127.0.0.1", httpAuth: { mode: "oauth" as const } };
  assert.equal(isHostAllowedForHttp("alpha-beta.trycloudflare.com", oauthCfg), true);
  assert.equal(isHostAllowedForHttp("node.tail1234.ts.net:8443", oauthCfg), true);
  assert.equal(isHostAllowedForHttp("evil.example.com", oauthCfg), false);

  const bearerCfg = { host: "127.0.0.1", httpAuth: { mode: "bearer" as const } };
  assert.equal(isHostAllowedForHttp("alpha-beta.trycloudflare.com", bearerCfg), false);
  assert.equal(isHostAllowedForHttp("127.0.0.1:8768", bearerCfg), true);

  const customCfg = {
    host: "127.0.0.1",
    httpAuth: { mode: "oauth" as const, publicUrl: "https://mcp.example.org:8443" },
  };
  assert.equal(isHostAllowedForHttp("mcp.example.org:8443", customCfg), true);
  assert.equal(isHostAllowedForHttp("other.example.org", customCfg), false);
});

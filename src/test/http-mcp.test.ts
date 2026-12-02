import test from "node:test";
import assert from "node:assert/strict";
import { runHttpServer, createDefaultConfig } from "../index.js";

test("Streamable HTTP MCP server handles health, initialize, and tools/list", async () => {
  const cfg = createDefaultConfig({ port: 3899, host: "127.0.0.1" });
  const srv = await runHttpServer(cfg);
  try {
    const health = (await fetch("http://127.0.0.1:3899/health").then((r) => r.json())) as {
      status: string;
    };
    assert.equal(health.status, "ok");

    const initRes = await fetch("http://127.0.0.1:3899/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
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

    const listRes = await fetch("http://127.0.0.1:3899/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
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
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

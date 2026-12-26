import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startMcpGateway } from "../gateway.js";
import {
  loadPersistedAdminToken,
  loadPersistedPasscode,
  savePersistedAdminToken,
  savePersistedPasscode,
} from "../oauth.js";

test("secret file persistence preserves both oauthPasscode and adminToken", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-secret-"));
  const secretPath = path.join(tmpDir, "gateway-secret.json");
  try {
    savePersistedPasscode("pass-123456", secretPath);
    savePersistedAdminToken("admin-token-abcdef123456", secretPath);
    assert.equal(loadPersistedPasscode(secretPath), "pass-123456");
    assert.equal(loadPersistedAdminToken(secretPath), "admin-token-abcdef123456");

    savePersistedPasscode("pass-654321", secretPath);
    assert.equal(loadPersistedPasscode(secretPath), "pass-654321");
    assert.equal(loadPersistedAdminToken(secretPath), "admin-token-abcdef123456");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("gateway /_admin/* enforces extension-only CORS and executes /_admin/agent/tools & /_admin/agent/call", async () => {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-ext-ws-"));
  fs.writeFileSync(path.join(wsDir, "hello.txt"), "bridge-ok\n", "utf8");

  const gw = await startMcpGateway({
    port: 0,
    host: "127.0.0.1",
    mountBrowser: false,
    mountAgent: true,
    agentWorkspace: wsDir,
    upstreams: [],
    auditLogPath: "memory",
    pidFilePath: "none",
    tasksStorePath: "memory",
    auth: {
      mode: "oauth",
      oauthPasscode: "ext-test-pass",
      oauthStatePath: "memory",
      oauthSecretPath: "memory",
    },
  });

  try {
    const base = `http://127.0.0.1:${gw.port}`;

    // 1. Chrome/Edge extension preflight is allowed
    const preflightChrome = await fetch(`${base}/_admin/status`, {
      method: "OPTIONS",
      headers: { Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
    });
    assert.equal(preflightChrome.status, 204);
    assert.equal(
      preflightChrome.headers.get("access-control-allow-origin"),
      "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
    );

    const preflightEdge = await fetch(`${base}/_admin/status`, {
      method: "OPTIONS",
      headers: { Origin: "extension://edgeextensionid123456" },
    });
    assert.equal(preflightEdge.status, 204);
    assert.equal(
      preflightEdge.headers.get("access-control-allow-origin"),
      "extension://edgeextensionid123456"
    );

    // 2. Arbitrary web origin preflight is rejected
    const preflightEvil = await fetch(`${base}/_admin/status`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(preflightEvil.status, 403);
    assert.equal(preflightEvil.headers.get("access-control-allow-origin"), null);

    // 3. List tools on /agent/mcp via /_admin/agent/tools
    const toolsRes = await fetch(`${base}/_admin/agent/tools`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Gateway-Admin-Token": gw.adminToken,
        Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
      },
      body: JSON.stringify({ route: "/agent/mcp" }),
    });
    assert.equal(toolsRes.status, 200);
    assert.equal(
      toolsRes.headers.get("access-control-allow-origin"),
      "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
    );
    const toolsBody = (await toolsRes.json()) as { ok: boolean; tools: Array<{ name: string }> };
    assert.equal(toolsBody.ok, true);
    assert.ok(toolsBody.tools.some((t) => t.name === "local_read_file"));

    // 4. Call local_read_file via /_admin/agent/call
    const callRes = await fetch(`${base}/_admin/agent/call`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Gateway-Admin-Token": gw.adminToken,
      },
      body: JSON.stringify({
        route: "/agent/mcp",
        name: "local_read_file",
        arguments: { path: "hello.txt" },
      }),
    });
    assert.equal(callRes.status, 200);
    const callBody = (await callRes.json()) as {
      ok: boolean;
      isError: boolean;
      content: Array<{ type: string; text?: string }>;
    };
    assert.equal(callBody.ok, true);
    assert.equal(callBody.isError, false);
    const joined = callBody.content.map((c) => c.text || "").join("\n");
    assert.match(joined, /bridge-ok/);
  } finally {
    await gw.close();
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test("browser-extension manifest.json is valid MV3 with Side Panel support for Chrome & Edge", () => {
  const extDir = path.resolve("browser-extension");
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8")) as Record<string, any>;
  assert.equal(manifest.manifest_version, 3);
  assert.ok(Array.isArray(manifest.permissions) && manifest.permissions.includes("sidePanel"));
  assert.equal(manifest.side_panel?.default_path, "sidepanel.html");
  for (const rel of ["background.js", "site-adapters.js", "content.js", "sidepanel.html", "sidepanel.css", "sidepanel.js", "icons/icon16.png", "icons/icon48.png", "icons/icon128.png"]) {
    assert.ok(fs.existsSync(path.join(extDir, rel)), `Missing extension asset: ${rel}`);
  }
});

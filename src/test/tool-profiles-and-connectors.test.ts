import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isToolAllowedByProfile, startMcpGateway } from "../gateway.js";
import { buildChatGptConnectorGuide } from "../recipes/chatgpt-connector.js";
import { buildClaudeConnectorGuide } from "../recipes/claude-connector.js";

function extractSseJson(raw: string): any {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("data:"));
  if (lines.length === 0) return JSON.parse(raw);
  const last = lines[lines.length - 1].replace(/^data:\s*/, "");
  return JSON.parse(last);
}

test("isToolAllowedByProfile applies include glob whereabouts and exclude overrides", () => {
  const profile = { includeTools: ["local_*", "agent_dispatch_*"], excludeTools: ["local_run_command", "*delete*"] };
  assert.equal(isToolAllowedByProfile("local_read_file", profile), true);
  assert.equal(isToolAllowedByProfile("agent_dispatch_task", profile), true);
  assert.equal(isToolAllowedByProfile("local_run_command", profile), false);
  assert.equal(isToolAllowedByProfile("desktop_delete_file", profile), false);
  assert.equal(isToolAllowedByProfile("browser_open", profile), false);
  assert.equal(isToolAllowedByProfile("anything", {}), true);
});

test("gateway mounts tool profile routes that filter tools/list and reject disallowed tool calls", async () => {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-profile-ws-"));
  fs.writeFileSync(path.join(wsDir, "hello.txt"), "profile-ok\n", "utf8");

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
    auth: { mode: "bearer", bearerToken: "profile-bearer-token" },
    toolProfiles: [
      {
        id: "coding-minimal",
        label: "Coding Minimal",
        sources: ["/agent/mcp"],
        includeTools: ["local_list_files", "local_read_file"],
      },
      {
        id: "no-local",
        sources: ["/agent/mcp"],
        excludeTools: ["local_*"],
      },
    ],
  });

  const post = (route: string, body: unknown) =>
    fetch(`${gw.url}${route}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer profile-bearer-token",
      },
      body: JSON.stringify(body),
    });

  try {
    const health = (await fetch(`${gw.url}/health`).then((r) => r.json())) as { routes: string[] };
    assert.ok(health.routes.includes("/agent/mcp"));
    assert.ok(health.routes.includes("/coding-minimal/mcp"));
    assert.ok(health.routes.includes("/no-local/mcp"));
    assert.equal(health.routes.includes("/browser/mcp"), false);

    // 1. Profile tools/list exposes only the allowlisted subset
    const listRes = await post("/coding-minimal/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    assert.equal(listRes.status, 200);
    const listPayload = extractSseJson(await listRes.text()) as { result: { tools: Array<{ name: string }> } };
    const names = listPayload.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["local_list_files", "local_read_file"]);

    // 2. Allowed tool call succeeds through the profile
    const callRes = await post("/coding-minimal/mcp", {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "local_read_file", arguments: { path: "hello.txt" } },
    });
    assert.equal(callRes.status, 200);
    const callPayload = extractSseJson(await callRes.text()) as {
      result: { isError?: boolean; content: Array<{ type: string; text?: string }> };
    };
    assert.notEqual(callPayload.result.isError, true);
    assert.match(callPayload.result.content.map((c) => c.text || "").join("\n"), /profile-ok/);

    // 3. Disallowed tool call returns an MCP isError result (no execution)
    const blockedRes = await post("/coding-minimal/mcp", {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "local_run_command", arguments: { command: "echo should-not-run" } },
    });
    assert.equal(blockedRes.status, 200);
    const blockedPayload = extractSseJson(await blockedRes.text()) as {
      result: { isError?: boolean; content: Array<{ text?: string }> };
    };
    assert.equal(blockedPayload.result.isError, true);
    assert.match(blockedPayload.result.content.map((c) => c.text || "").join("\n"), /not exposed/i);

    // 4. Exclude-only profile strips local_* tools
    const noLocalRes = await post("/no-local/mcp", { jsonrpc: "2.0", id: 4, method: "tools/list", params: {} });
    assert.equal(noLocalRes.status, 200);
    const noLocalPayload = extractSseJson(await noLocalRes.text()) as { result: { tools: Array<{ name: string }> } };
    assert.equal(noLocalPayload.result.tools.some((t) => t.name.startsWith("local_")), false);
    assert.ok(noLocalPayload.result.tools.length > 0);

    // 5. Profile routes still require auth
    const unauth = await fetch(`${gw.url}/coding-minimal/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/list", params: {} }),
    });
    assert.equal(unauth.status, 401);

    // 6. Unknown route stays 404
    const missing = await post("/nope/mcp", { jsonrpc: "2.0", id: 6, method: "tools/list", params: {} });
    assert.equal(missing.status, 404);
  } finally {
    await gw.close();
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test("gateway rejects tool profiles whose source route or id is invalid", async () => {
  await assert.rejects(
    () =>
      startMcpGateway({
        port: 0,
        host: "127.0.0.1",
        mountBrowser: false,
        mountAgent: true,
        agentWorkspace: os.tmpdir(),
        upstreams: [],
        auditLogPath: "memory",
        pidFilePath: "none",
        auth: { mode: "bearer", bearerToken: "x-profile-token" },
        toolProfiles: [{ id: "bad", sources: ["/does-not-exist/mcp"] }],
      }),
    /unknown source route/i
  );

  await assert.rejects(
    () =>
      startMcpGateway({
        port: 0,
        host: "127.0.0.1",
        mountBrowser: false,
        mountAgent: true,
        agentWorkspace: os.tmpdir(),
        upstreams: [],
        auditLogPath: "memory",
        pidFilePath: "none",
        auth: { mode: "bearer", bearerToken: "x-profile-token" },
        toolProfiles: [{ id: "agent", sources: ["/agent/mcp"] }],
      }),
    /collides/i
  );
});

test("ChatGPT and Claude connector guides render public MCP endpoints and onboarding steps", () => {
  const chatgpt = buildChatGptConnectorGuide({
    publicUrl: "https://demo.tailnet.ts.net:8443/",
    route: "coding-minimal",
    passcode: "pass-123",
    serverName: "Local Coding",
  });
  assert.equal(chatgpt.mcpUrl, "https://demo.tailnet.ts.net:8443/coding-minimal/mcp");
  assert.equal(chatgpt.openUrl, "https://chatgpt.com/#settings/Connectors");
  assert.equal(chatgpt.warnings.length, 0);
  assert.match(chatgpt.markdown, /https:\/\/demo\.tailnet\.ts\.net:8443\/coding-minimal\/mcp/);
  assert.match(chatgpt.markdown, /Developer mode/i);
  assert.match(chatgpt.markdown, /pass-123/);

  const claude = buildClaudeConnectorGuide({
    publicUrl: "https://demo.tailnet.ts.net:8443",
    route: "/agent/mcp",
  });
  assert.equal(claude.mcpUrl, "https://demo.tailnet.ts.net:8443/agent/mcp");
  assert.equal(claude.openUrl, "https://claude.ai/settings/connectors");
  assert.match(claude.markdown, /Add custom connector/i);
  assert.match(claude.markdown, /Dynamic Client Registration/i);

  const localOnly = buildClaudeConnectorGuide({});
  assert.equal(localOnly.mcpUrl, "http://127.0.0.1:8768/agent/mcp");
  assert.ok(localOnly.warnings.length > 0);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { loadPreferences, savePreferences, normalizeChannel } from "../preferences.js";
import { mountDshRoutes, type DshWebServerRoute } from "../dsh-host.js";
import {
  browserMatchesChannel,
  inspectUrlForChannel,
  readDevToolsActivePort,
} from "../browser-launcher.js";

test("preferences load/save handles defaults, updates, and clearing", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-pref-"));
  const prefPath = path.join(tmpDir, "config.json");
  try {
    const initial = loadPreferences(prefPath);
    assert.equal(initial.preferredChannel, "auto");
    assert.equal(initial.profileMode, "research");
    assert.equal(initial.security?.mode, "standard");
    assert.equal(initial.security?.allowEvaluate, false);

    const saved = savePreferences(
      { preferredChannel: "edge", preferredProfile: "Profile 2", downloadDir: "D:\\Papers" },
      prefPath
    );
    assert.equal(saved.preferredChannel, "edge");
    assert.equal(saved.preferredProfile, "Profile 2");
    assert.equal(saved.downloadDir, "D:\\Papers");

    const reloaded = loadPreferences(prefPath);
    assert.equal(reloaded.preferredChannel, "edge");
    assert.equal(reloaded.preferredProfile, "Profile 2");

    const cleared = savePreferences({ preferredChannel: "auto", preferredProfile: "" }, prefPath);
    assert.equal(cleared.preferredChannel, "auto");
    assert.equal(cleared.preferredProfile, undefined);
    assert.equal(normalizeChannel("invalid"), "auto");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("browserMatchesChannel and inspectUrlForChannel identify Chrome/Edge/Brave accurately", () => {
  assert.equal(browserMatchesChannel("Chrome/158.0.8127.38", "chrome"), true);
  assert.equal(browserMatchesChannel("Chrome/158.0.8127.38", "edge"), false);
  assert.equal(browserMatchesChannel("Edg/131.0.2903.51", "edge"), true);
  assert.equal(browserMatchesChannel("Chrome/131.0.0.0 Edg/131.0.0.0", "chrome"), false);
  assert.equal(inspectUrlForChannel("edge"), "edge://inspect/#remote-debugging");
  assert.equal(inspectUrlForChannel("chrome"), "chrome://inspect/#remote-debugging");
});

test("readDevToolsActivePort parses valid files and ignores malformed ones", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-port-"));
  try {
    assert.equal(readDevToolsActivePort(tmpDir), null);
    fs.writeFileSync(path.join(tmpDir, "DevToolsActivePort"), "9222\n/devtools/browser/abc-123\n");
    const parsed = readDevToolsActivePort(tmpDir);
    assert.deepEqual(parsed, {
      port: 9222,
      wsPath: "/devtools/browser/abc-123",
      wsUrl: "ws://127.0.0.1:9222/devtools/browser/abc-123",
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("mountDshRoutes serves status and persists browser selection over HTTP", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-dsh-"));
  const prefPath = path.join(tmpDir, "config.json");
  const routes: DshWebServerRoute[] = [];
  const dispose = mountDshRoutes(
    {
      register(route) {
        routes.push(route);
        return () => {};
      },
    },
    { preferencesPath: prefPath, cdpUrl: "http://127.0.0.1:65432" }
  );

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const match = routes.find((r) => r.path === pathname);
    if (!match) {
      res.writeHead(404);
      res.end();
      return;
    }
    await match.handler(req, res);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const statusRes = await fetch(`${baseUrl}/api/local-browser-mcp/status`);
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as { preferences: { preferredChannel: string }; browsers: unknown[] };
    assert.equal(statusBody.preferences.preferredChannel, "auto");
    assert.ok(Array.isArray(statusBody.browsers));

    const selectRes = await fetch(`${baseUrl}/api/local-browser-mcp/select`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preferredChannel: "edge", preferredProfile: "Profile 2" }),
    });
    assert.equal(selectRes.status, 200);
    const selectBody = (await selectRes.json()) as {
      ok: boolean;
      preferences: { preferredChannel: string; preferredProfile?: string };
    };
    assert.equal(selectBody.ok, true);
    assert.equal(selectBody.preferences.preferredChannel, "edge");
    assert.equal(selectBody.preferences.preferredProfile, "Profile 2");
  } finally {
    dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

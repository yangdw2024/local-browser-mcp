import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { loadPreferences, savePreferences, normalizeChannel } from "../preferences.js";
import {
  apply as applyDshHost,
  isAllowedDshRequest,
  isLoopbackHostHeader,
  mountDshRoutes,
  registerDshBrowserTools,
  type DshToolDefinition,
  type DshWebServerRoute,
} from "../dsh-host.js";
import { LocalBrowserManager } from "../cdp-client.js";
import { createDefaultConfig, resolveHttpAuthConfig } from "../mcp-server.js";
import { isLoopbackAddress } from "../oauth.js";
import {
  assertHttpOrHttpsUrl,
  resolveDownloadTargetPath,
  sanitizeDownloadFilenameStrict,
} from "../cdp-client.js";
import {
  assertSafeProfileDirectory,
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

    // Security: block file:// origin, foreign localhost port, and text/plain POST
    const fileOriginRes = await fetch(`${baseUrl}/api/local-browser-mcp/select`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "file://" },
      body: JSON.stringify({ preferredChannel: "chrome" }),
    });
    assert.equal(fileOriginRes.status, 403);

    const crossPortRes = await fetch(`${baseUrl}/api/local-browser-mcp/select`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:9999" },
      body: JSON.stringify({ preferredChannel: "chrome" }),
    });
    assert.equal(crossPortRes.status, 403);

    const textPlainRes = await fetch(`${baseUrl}/api/local-browser-mcp/select`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ preferredChannel: "chrome" }),
    });
    assert.equal(textPlainRes.status, 415);

    const badProfileRes = await fetch(`${baseUrl}/api/local-browser-mcp/launch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profileDirectory: "../evil" }),
    });
    assert.equal(badProfileRes.status, 400);
  } finally {
    dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("download path confinement, protocol check, profile validation, and DSH ctx.tools registration", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-sec-"));
  try {
    assert.throws(() => assertHttpOrHttpsUrl("file:///etc/passwd"), /Only http: and https:/);
    assert.throws(() => assertHttpOrHttpsUrl("javascript:alert(1)"), /Only http: and https:/);
    assert.doesNotThrow(() => assertHttpOrHttpsUrl("https://pubs.acs.org/doi/pdf/10.1021/test"));

    assert.throws(() => sanitizeDownloadFilenameStrict("../../evil.txt"), /Invalid download filename/);
    assert.throws(() => resolveDownloadTargetPath("/etc/passwd", tmpDir, "paper.pdf", [tmpDir]), /outside allowed/);
    const okPath = resolveDownloadTargetPath("sub/paper.pdf", tmpDir, "paper.pdf", [tmpDir]);
    assert.equal(okPath, path.join(tmpDir, "sub", "paper.pdf"));

    assert.throws(() => assertSafeProfileDirectory("../bad"), /Invalid browser profile/);
    assert.throws(() => assertSafeProfileDirectory("--js-flags=foo"), /Invalid browser profile/);
    assert.equal(assertSafeProfileDirectory("Profile 18"), "Profile 18");

    const registeredTools: DshToolDefinition[] = [];
    const cleanups: Array<() => void> = [];
    applyDshHost({
      inject(deps, cb) {
        if (deps.includes("tools")) {
          const d = cb({
            inject: () => {},
            effect: (fn) => {
              const c = fn();
              if (c) cleanups.push(c);
            },
            tools: {
              register(def) {
                registeredTools.push(def);
                return () => {};
              },
            },
          });
          if (typeof d === "function") cleanups.push(d);
        }
      },
      effect: () => {},
    });
    assert.equal(registeredTools.length, 21);
    for (const t of registeredTools) {
      assert.equal(typeof t.output.render, "function");
      assert.equal(t.parameters.type, "object");
    }
    const selectTool = registeredTools.find((t) => t.name === "browser_select");
    assert.ok(selectTool);
    const props = (selectTool.parameters as { properties?: Record<string, unknown> }).properties || {};
    assert.equal("download_dir" in props, false);

    for (const c of cleanups) c();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("DSH host request guard, loopback regex, fail-closed auth mode, and image admission", async () => {
  // 1. Strict loopback host/address validation
  assert.equal(isLoopbackHostHeader(undefined), false);
  assert.equal(isLoopbackHostHeader(""), false);
  assert.equal(isLoopbackHostHeader("::1.evil.com:3000"), false);
  assert.equal(isLoopbackHostHeader("127.evil.com:3000"), false);
  assert.equal(isLoopbackHostHeader("127.0.0.1:3000"), true);
  assert.equal(isLoopbackHostHeader("[::1]:3000"), true);
  assert.equal(isLoopbackAddress("127.evil.com"), false);
  assert.equal(isLoopbackAddress("127.0.0.1"), true);

  // 2. LAN/Tailscale GET /status without Origin succeeds, while cross-site & non-loopback POST without Origin fail
  assert.equal(
    isAllowedDshRequest(
      { method: "GET", headers: { host: "192.168.1.50:3000", "sec-fetch-site": "same-origin" } } as unknown as http.IncomingMessage,
      { allowSameOriginGet: true }
    ).ok,
    true
  );
  assert.equal(
    isAllowedDshRequest(
      { method: "GET", headers: { host: "192.168.1.50:3000", "sec-fetch-site": "cross-site" } } as unknown as http.IncomingMessage,
      { allowSameOriginGet: true }
    ).ok,
    false
  );
  assert.equal(
    isAllowedDshRequest(
      { method: "POST", headers: { host: "192.168.1.50:3000", "content-type": "application/json" } } as unknown as http.IncomingMessage,
      { requireJsonContentType: true }
    ).ok,
    false
  );

  // 3. Unknown HTTP auth mode fails closed instead of falling back to "none"
  assert.throws(() => resolveHttpAuthConfig({ mode: "Bearer" as unknown as "bearer" }), /Invalid HTTP auth mode/);

  // 4. browser_screenshot admits image via ctx.get('attachments') + llm, or degrades to text when unsupported
  const manager = new LocalBrowserManager(createDefaultConfig({ autoLaunch: false }));
  (manager as unknown as { screenshot: () => Promise<{ tabId: string; mimeType: string; dataBase64: string }> }).screenshot =
    async () => ({
      tabId: "tab-1",
      mimeType: "image/png",
      dataBase64: Buffer.from("fake-png").toString("base64"),
    });

  const visionTools: DshToolDefinition[] = [];
  const disposeVision = registerDshBrowserTools(
    {
      register(def) {
        visionTools.push(def);
        return () => {};
      },
    },
    manager,
    {
      get(name) {
        if (name === "attachments") {
          return { saveImages: async () => [{ attachmentId: "att-123", mediaType: "image/png" }] };
        }
        if (name === "llm") {
          return { resolveModelInfo: async () => ({ inputModalities: ["text", "image"] }) };
        }
        return undefined;
      },
    }
  );
  const shotTool = visionTools.find((t) => t.name === "browser_screenshot");
  assert.ok(shotTool);
  const okOut = (await shotTool.execute({}, {
    agent: { options: { provider: "openai", model: "gpt-4o" } },
  })) as { content: Array<Record<string, unknown>> };
  assert.deepEqual(okOut.content[0], {
    type: "image",
    attachment: { attachmentId: "att-123", mediaType: "image/png" },
  });
  assert.equal("data" in okOut.content[0], false);
  disposeVision();

  const textOnlyTools: DshToolDefinition[] = [];
  const disposeText = registerDshBrowserTools(
    {
      register(def) {
        textOnlyTools.push(def);
        return () => {};
      },
    },
    manager,
    {
      get(name) {
        if (name === "attachments") return { saveImages: async () => [] };
        if (name === "llm") return { resolveModelInfo: async () => ({ inputModalities: ["text"] }) };
        return undefined;
      },
    }
  );
  const degradedOut = (await textOnlyTools.find((t) => t.name === "browser_screenshot")!.execute({}, {
    agent: { options: { provider: "deepseek", model: "deepseek-chat" } },
  })) as { content: Array<Record<string, unknown>> };
  assert.equal(degradedOut.content[0].type, "text");
  assert.match(String(degradedOut.content[0].text), /does not declare image input/);
  disposeText();

  // 5. selectBrowser rejects unsafe profileDirectory
  await assert.rejects(
    () => manager.selectBrowser({ channel: "auto", profileDirectory: "../evil" }),
    /Invalid browser profile/
  );
  manager.dispose();
});

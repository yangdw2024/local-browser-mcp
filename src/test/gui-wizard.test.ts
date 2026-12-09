import test from "node:test";
import assert from "node:assert/strict";
import { startGuiWizard } from "../gui-wizard.js";

test("GUI wizard serves HTML, enforces CSRF token, and returns status JSON", async () => {
  const handle = await startGuiWizard({ port: 0, openBrowser: false });
  try {
    const pageRes = await fetch(handle.url);
    assert.equal(pageRes.status, 200);
    const html = await pageRes.text();
    assert.match(html, /Local Browser MCP/);
    assert.ok(html.includes(handle.csrfToken));

    // Request without CSRF token must be rejected with 403
    const unauth = await fetch(`${handle.url}api/status`);
    assert.equal(unauth.status, 403);

    // Request with valid CSRF token succeeds
    const auth = await fetch(`${handle.url}api/status`, {
      headers: { "X-CSRF-Token": handle.csrfToken },
    });
    assert.equal(auth.status, 200);
    const data = (await auth.json()) as {
      clients: unknown[];
      detectedBrowsers: unknown[];
      preferences: { preferredChannel: string };
      ecosystem: { browsers: unknown[] };
    };
    assert.ok(Array.isArray(data.clients));
    assert.ok(data.clients.length >= 5);
    assert.ok(Array.isArray(data.detectedBrowsers));
    assert.equal(typeof data.preferences.preferredChannel, "string");
    assert.ok(Array.isArray(data.ecosystem.browsers));
  } finally {
    await handle.close();
  }
});

import net from "node:net";
import { isHostAllowedForHttp } from "../transports.js";

test("GUI wizard and Host validator block malformed Host DoS, cross-site Origin, 400/413, and emit CSP", async () => {
  assert.equal(isHostAllowedForHttp("[", { host: "127.0.0.1" }), false);
  assert.equal(isHostAllowedForHttp("127.0.0.1:notaport", { host: "127.0.0.1" }), false);
  assert.equal(isHostAllowedForHttp("127.0.0.1:8765", { host: "127.0.0.1" }), true);
  const handle = await startGuiWizard({ port: 0, openBrowser: false });
  try {
    const pageRes = await fetch(handle.url);
    assert.match(pageRes.headers.get("content-security-policy") || "", /script-src 'nonce-/);
    const rawResp = await new Promise<string>((resolve, reject) => {
      const sock = net.createConnection({ host: "127.0.0.1", port: handle.port }, () => {
        sock.write("GET / HTTP/1.1\r\nHost: [\r\nConnection: close\r\n\r\n");
      });
      let buf = "";
      sock.on("data", (d) => (buf += d.toString("utf8")));
      sock.on("end", () => resolve(buf));
      sock.on("error", reject);
    });
    assert.match(rawResp, /HTTP\/1\.1 403/);
    const crossOrigin = await fetch(`${handle.url}api/select`, {
      method: "POST",
      headers: { "X-CSRF-Token": handle.csrfToken, Origin: "https://evil.com", "Content-Type": "application/json" },
      body: JSON.stringify({ preferredChannel: "chrome" }),
    });
    assert.equal(crossOrigin.status, 403);
    const badJson = await fetch(`${handle.url}api/select`, {
      method: "POST",
      headers: { "X-CSRF-Token": handle.csrfToken, "Content-Type": "application/json" },
      body: "{bad_json",
    });
    assert.equal(badJson.status, 400);
    const bigBody = await fetch(`${handle.url}api/select`, {
      method: "POST",
      headers: { "X-CSRF-Token": handle.csrfToken, "Content-Type": "application/json" },
      body: "x".repeat(70000),
    });
    assert.equal(bigBody.status, 413);
  } finally {
    await handle.close();
  }
});

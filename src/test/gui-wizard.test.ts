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

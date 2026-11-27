import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeFilename,
  extractFilenameFromDisposition,
  inferFilenameFromUrl,
} from "../cdp-client.js";
import { renderClientConfig } from "../setup-snippets.js";
import { discoverBrowsers, getManagedProfileDir } from "../browser-launcher.js";
import { createDefaultConfig, createMcpServer } from "../mcp-server.js";
import { LocalBrowserManager } from "../cdp-client.js";

test("sanitizeFilename strips illegal path characters", () => {
  assert.equal(sanitizeFilename('paper: "2025" <SI>?.pdf'), "paper_ _2025_ _SI__.pdf");
  assert.equal(sanitizeFilename("   "), "download.bin");
});

test("extractFilenameFromDisposition handles plain and RFC5987 filenames", () => {
  assert.equal(
    extractFilenameFromDisposition('attachment; filename="si_data_2025.pdf"'),
    "si_data_2025.pdf"
  );
  assert.equal(
    extractFilenameFromDisposition("attachment; filename*=UTF-8''%E6%96%87%E7%8C%AE.pdf"),
    "文献.pdf"
  );
  assert.equal(extractFilenameFromDisposition(""), null);
});

test("inferFilenameFromUrl appends extension from content-type when missing", () => {
  assert.equal(
    inferFilenameFromUrl("https://pubs.acs.org/doi/pdf/10.1021/jacs.12345", "application/pdf"),
    "jacs.12345"
  );
  assert.equal(
    inferFilenameFromUrl("https://example.org/download?id=99", "application/pdf"),
    "download.pdf"
  );
  assert.equal(
    inferFilenameFromUrl("https://example.org/si-archive", "application/zip"),
    "si-archive.zip"
  );
});

test("renderClientConfig generates snippets for all supported agents", () => {
  const all = renderClientConfig("all", { autoLaunch: true });
  assert.match(all, /DeepSeek Harness/);
  assert.match(all, /Codex/);
  assert.match(all, /Antigravity/);
  assert.match(all, /Doubao/);
  assert.match(all, /--auto-launch/);
});

test("discoverBrowsers and managed profile dir return valid structures", () => {
  const browsers = discoverBrowsers();
  assert.ok(Array.isArray(browsers));
  const dir = getManagedProfileDir("chrome");
  assert.match(dir, /local-browser-mcp/);
});

test("createMcpServer instantiates cleanly with default config", () => {
  const cfg = createDefaultConfig();
  const manager = new LocalBrowserManager(cfg);
  const server = createMcpServer(manager);
  assert.ok(server);
  manager.dispose();
});

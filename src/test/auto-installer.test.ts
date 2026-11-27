import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  mergeJsonMcpConfig,
  removeJsonMcpConfig,
  mergeTomlMcpConfig,
  removeTomlMcpConfig,
  installForClient,
  uninstallForClient,
} from "../auto-installer.js";

test("mergeJsonMcpConfig creates new config and preserves existing servers", () => {
  const created = mergeJsonMcpConfig(null, "local-browser", ["-y", "local-browser-mcp", "serve", "--auto-launch"]);
  assert.equal(created.existed, false);
  const parsed = JSON.parse(created.content);
  assert.equal(parsed.mcpServers["local-browser"].command, "npx");

  const existing = JSON.stringify({
    theme: "dark",
    mcpServers: { other: { command: "node", args: ["other.js"] } },
  });
  const merged = mergeJsonMcpConfig(existing, "local-browser", ["-y", "local-browser-mcp", "serve"]);
  assert.equal(merged.existed, false);
  const mergedParsed = JSON.parse(merged.content);
  assert.equal(mergedParsed.theme, "dark");
  assert.deepEqual(mergedParsed.mcpServers.other, { command: "node", args: ["other.js"] });
  assert.equal(mergedParsed.mcpServers["local-browser"].command, "npx");

  // Idempotent update
  const updated = mergeJsonMcpConfig(merged.content, "local-browser", ["-y", "local-browser-mcp", "serve", "--auto-launch"]);
  assert.equal(updated.existed, true);

  // Clean removal
  const removed = removeJsonMcpConfig(updated.content, "local-browser");
  assert.equal(removed.removed, true);
  const afterRemove = JSON.parse(removed.content);
  assert.equal(afterRemove.mcpServers["local-browser"], undefined);
  assert.ok(afterRemove.mcpServers.other);
});

test("mergeJsonMcpConfig refuses malformed JSON instead of clobbering", () => {
  assert.throws(() => mergeJsonMcpConfig("{ bad json", "local-browser", ["serve"]), /malformed/i);
});

test("mergeTomlMcpConfig appends, updates in place, and removes cleanly", () => {
  const initial = `model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "node"\nargs = ["x.js"]\n`;
  const appended = mergeTomlMcpConfig(initial, "local_browser", ["-y", "local-browser-mcp", "serve"]);
  assert.equal(appended.existed, false);
  assert.match(appended.content, /\[mcp_servers\.other\]/);
  assert.match(appended.content, /\[mcp_servers\.local_browser\]/);

  // Insert another table after local_browser to verify middle-of-file replacement
  const withTrailing = appended.content + `\n[features]\nfoo = true\n`;
  const replaced = mergeTomlMcpConfig(withTrailing, "local_browser", ["-y", "local-browser-mcp", "serve", "--auto-launch"]);
  assert.equal(replaced.existed, true);
  assert.match(replaced.content, /--auto-launch/);
  assert.match(replaced.content, /\[features\]\nfoo = true/);

  const removed = removeTomlMcpConfig(replaced.content, "local_browser");
  assert.equal(removed.removed, true);
  assert.doesNotMatch(removed.content, /\[mcp_servers\.local_browser\]/);
  assert.match(removed.content, /\[mcp_servers\.other\]/);
  assert.match(removed.content, /\[features\]\nfoo = true/);
});

test("installForClient and uninstallForClient create backup files on disk", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-test-"));
  try {
    const jsonPath = path.join(tmpDir, "mcp.json");
    fs.writeFileSync(jsonPath, JSON.stringify({ mcpServers: { keep: { command: "echo" } } }), "utf8");

    const res1 = installForClient("cursor", { overridePath: jsonPath });
    assert.equal(res1.action, "installed");
    assert.ok(res1.backupPath && fs.existsSync(res1.backupPath), "expected backup file");

    const parsed = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    assert.ok(parsed.mcpServers.keep);
    assert.ok(parsed.mcpServers["local-browser"]);

    const res2 = uninstallForClient("cursor", { overridePath: jsonPath });
    assert.equal(res2.action, "uninstalled");
    const after = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    assert.ok(after.mcpServers.keep);
    assert.equal(after.mcpServers["local-browser"], undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

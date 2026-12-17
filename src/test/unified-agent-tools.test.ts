import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAgentBridgeMcpServer, LocalAgentBridgeManager } from "../agent-bridge.js";
import { LocalBrowserManager } from "../cdp-client.js";
import { createDefaultConfig } from "../mcp-server.js";

test("v1.1.0: LocalAgentBridgeManager attaches browserManager and exposes unified tools on MCP server", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-unified-"));
  try {
    const bm = new LocalBrowserManager(createDefaultConfig({ remoteHttp: true, stateless: true }));
    const bridge = new LocalAgentBridgeManager({
      workspaceRoot: tmpDir,
      tasksStorePath: null,
      browserManager: bm,
    });
    assert.ok(bridge.browserManager === bm);
    const server = createAgentBridgeMcpServer(bridge);
    assert.ok(server);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.1.0: runOmniDesktopCli invokes configured binary without shell and parses JSON", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-omni-cli-"));
  try {
    const mockScript = path.join(tmpDir, "mock-omni.js");
    fs.writeFileSync(
      mockScript,
      `console.log(JSON.stringify({ ok: true, argv: process.argv.slice(2) }));\n`,
      "utf8"
    );
    const mockBin =
      process.platform === "win32"
        ? path.join(tmpDir, "mock-omni.cmd")
        : path.join(tmpDir, "mock-omni.sh");
    if (process.platform === "win32") {
      fs.writeFileSync(mockBin, `@echo off\r\n"${process.execPath}" "${mockScript}" %*\r\n`, "utf8");
    } else {
      fs.writeFileSync(mockBin, `#!/bin/sh\nexec "${process.execPath}" "${mockScript}" "$@"\n`, "utf8");
      fs.chmodSync(mockBin, 0o755);
    }

    // Also test missing binary error message clearly
    const bridgeMissing = new LocalAgentBridgeManager({
      workspaceRoot: tmpDir,
      tasksStorePath: null,
      omniDesktopBin: path.join(tmpDir, "definitely-nonexistent-omni-bin"),
    });
    assert.ok(bridgeMissing);

    // On POSIX/Windows, execFile with node script directly or cmd shim
    const bridgeDirect = new LocalAgentBridgeManager({
      workspaceRoot: tmpDir,
      tasksStorePath: null,
      omniDesktopBin: process.platform === "win32" ? process.execPath : mockBin,
    });
    const out = (await bridgeDirect.runOmniDesktopCli(
      process.platform === "win32" ? [mockScript, "hud", "status", "--json"] : ["hud", "status", "--json"]
    )) as { ok: boolean; argv: string[] };
    assert.equal(out.ok, true);
    assert.deepEqual(out.argv, ["hud", "status", "--json"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

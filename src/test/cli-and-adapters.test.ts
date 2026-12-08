import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  checkAdapter,
  detectLocalCliTools,
  getDefaultSecurityPolicy,
  initAdapter,
  listAdapters,
  LocalBrowserManager,
  runAdapter,
  validateAdapterSpec,
  createDefaultConfig,
  createMcpServer,
  PACKAGE_VERSION,
} from "../index.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FORCE_INSTALLED = (process.env.CLI_ANYTHING_FORCE_INSTALLED || "").trim() === "1";

test("detectLocalCliTools includes cli-hub, douyin-open-cli, and omni-desktop", () => {
  const tools = detectLocalCliTools();
  const names = new Set(tools.map((t) => t.name));
  assert.ok(names.has("cli-hub"));
  assert.ok(names.has("douyin-open-cli"));
  assert.ok(names.has("omni-desktop"));
});

test("Site Adapters enforce readOnly, schema, DEFAULT_DENY_PATTERNS, and research-strict policy", () => {
  const stdPolicy = getDefaultSecurityPolicy({ mode: "standard" });
  const strictPolicy = getDefaultSecurityPolicy({ mode: "research-strict" });

  // 1. Reject write adapter or JS injection
  const badWrite = validateAdapterSpec(
    {
      name: "bad-write",
      domain: "arxiv.org",
      allowedHosts: ["arxiv.org"],
      readOnly: false,
      mode: "cdp-extract",
      urlTemplate: "https://arxiv.org/abs/{{id}}",
      extract: { title: "h1" },
    },
    stdPolicy
  );
  assert.equal(badWrite.valid, false);
  assert.ok(badWrite.errors.some((e) => e.includes("readOnly")));

  const badJs = validateAdapterSpec(
    {
      name: "bad-js",
      domain: "arxiv.org",
      allowedHosts: ["arxiv.org"],
      readOnly: true,
      mode: "cdp-extract",
      urlTemplate: "https://arxiv.org/abs/{{id}}",
      extract: { title: "() => document.cookie" },
    },
    stdPolicy
  );
  assert.equal(badJs.valid, false);
  assert.ok(badJs.errors.some((e) => e.includes("forbidden executable")));

  // 2. Reject high-risk banking/cloud domain even in standard mode
  const badBank = validateAdapterSpec(
    {
      name: "bank-leak",
      domain: "www.paypal.com",
      allowedHosts: ["www.paypal.com"],
      readOnly: true,
      mode: "cdp-extract",
      urlTemplate: "https://www.paypal.com/myaccount/{{id}}",
      extract: { bal: ".balance" },
    },
    stdPolicy
  );
  assert.equal(badBank.valid, false);
  assert.ok(badBank.errors.some((e) => e.includes("blocked by security policy")));

  // 3. Reject non-academic domain in research-strict mode
  const nonAcademic = validateAdapterSpec(
    {
      name: "news-site",
      domain: "example.com",
      allowedHosts: ["example.com"],
      readOnly: true,
      mode: "cdp-extract",
      urlTemplate: "https://example.com/{{id}}",
      extract: { title: "h1" },
    },
    strictPolicy
  );
  assert.equal(nonAcademic.valid, false);

  // 4. Bundled safe academic adapters pass research-strict
  const arxivCheck = checkAdapter("arxiv-abs", { policy: strictPolicy });
  assert.equal(arxivCheck.valid, true);
  const crossrefCheck = checkAdapter("crossref-doi", { policy: strictPolicy });
  assert.equal(crossrefCheck.valid, true);
});

test("Site Adapter CRUD (list/init/check/run) and fetch-json sanitization work end-to-end", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-adapters-"));
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        message: {
          title: ["Solid-State\u200B Electrolyte Study"],
          DOI: "10.1000/test-doi",
        },
      })
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };

  try {
    const created = initAdapter({
      name: "local-mock-doi",
      domain: "127.0.0.1",
      mode: "fetch-json",
      urlTemplate: `http://127.0.0.1:${addr.port}/works/{{doi}}`,
      dir: tmpDir,
    });
    assert.equal(created.created, true);

    const listed = listAdapters({ dir: tmpDir });
    assert.ok(listed.adapters.some((a) => a.name === "local-mock-doi" && a.source === "user"));
    assert.ok(listed.adapters.some((a) => a.name === "arxiv-abs" && a.source === "bundled"));

    const dry = await runAdapter({
      nameOrPath: "local-mock-doi",
      args: { doi: "10.1000/abc" },
      dir: tmpDir,
      dryRun: true,
    });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.match(dry.resolvedUrl, /10\.1000%2Fabc/);

    const live = await runAdapter({
      nameOrPath: "local-mock-doi",
      args: { doi: "10.1000/abc" },
      dir: tmpDir,
      dryRun: false,
    });
    assert.equal(live.ok, true);
    assert.equal(live.data?.title, "Solid-State Electrolyte Study");
    assert.equal(live.data?.doi, "10.1000/test-doi");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("LocalBrowserManager waitForHuman two-stage begin/complete captures QR PNG + TTL and verifies completion", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-qr-"));
  const cfg = createDefaultConfig();
  const manager = new LocalBrowserManager(cfg) as unknown as {
    getSession: (tabId?: string) => Promise<{ session: { targetId: string; send: Function }; url: string }>;
    activateTab: (id: string) => Promise<void>;
    screenshot: (opts: unknown) => Promise<{ tabId: string; mimeType: string; dataBase64: string }>;
    evalExpression: (session: unknown, expr: string) => Promise<unknown>;
    waitForHuman: (opts: unknown) => Promise<Record<string, unknown>>;
    dispose: () => void;
  };

  let clearedFlag = false;
  manager.getSession = async () => ({ session: { targetId: "tab-qr-1", send: async () => ({}) }, url: "https://example.org/login" });
  manager.activateTab = async () => {};
  manager.screenshot = async () => ({
    tabId: "tab-qr-1",
    mimeType: "image/png",
    dataBase64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64"),
  });
  manager.evalExpression = async (_session: unknown, expr: string) => {
    if (expr.includes("getBoundingClientRect")) {
      return { x: 10, y: 20, width: 220, height: 220 };
    }
    return {
      url: clearedFlag ? "https://example.org/dashboard" : "https://example.org/login",
      title: "Login",
      challenge: !clearedFlag,
      selectorFound: true,
      urlMatched: clearedFlag,
    };
  };

  try {
    const outQr = path.join(tmpDir, "qr.png");
    const beginRes = await manager.waitForHuman({
      stage: "begin",
      ttlSec: 120,
      outPath: outQr,
      reason: "Scan WebVPN QR",
    });
    assert.equal(beginRes.status, "qr_ready");
    assert.equal(beginRes.stage, "begin");
    assert.equal(beginRes.ttlSec, 120);
    assert.ok(fs.existsSync(outQr));
    assert.deepEqual(fs.readFileSync(outQr).subarray(0, 4), Buffer.from([137, 80, 78, 71]));

    const pendingRes = await manager.waitForHuman({ stage: "complete", nonBlocking: true, urlContains: "/dashboard" });
    assert.equal(pendingRes.status, "waiting_for_human");
    assert.equal(pendingRes.cleared, false);

    clearedFlag = true;
    const doneRes = await manager.waitForHuman({ stage: "complete", nonBlocking: true, urlContains: "/dashboard" });
    assert.equal(doneRes.status, "cleared");
    assert.equal(doneRes.cleared, true);

    const server = createMcpServer(manager as unknown as LocalBrowserManager);
    assert.ok(server);
  } finally {
    manager.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Real CLI subprocess checks (--json envelopes, adapter CRUD, error paths)", () => {
  const tmpAdapters = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-cli-adp-"));
  const distCli = path.join(REPO_ROOT, "dist", "cli.js");
  assert.ok(fs.existsSync(distCli), "dist/cli.js must be built before running tests");

  const runCli = (args: string[]) => {
    if (FORCE_INSTALLED) {
      const bin = process.platform === "win32" ? "local-browser-mcp.cmd" : "local-browser-mcp";
      return spawnSync(bin, args, {
        encoding: "utf8",
        shell: process.platform === "win32",
        env: { ...process.env, LOCAL_BROWSER_ADAPTERS_DIR: tmpAdapters },
      });
    }
    return spawnSync(process.execPath, [distCli, ...args], {
      encoding: "utf8",
      env: { ...process.env, LOCAL_BROWSER_ADAPTERS_DIR: tmpAdapters },
    });
  };

  try {
    const doc = runCli(["doctor", "--json"]);
    assert.equal(doc.status, 0, doc.stderr);
    const docJson = JSON.parse(doc.stdout) as { ok: boolean; data: { version: string } };
    assert.equal(docJson.ok, true);
    assert.equal(docJson.data.version, PACKAGE_VERSION);

    const init = runCli(["adapter", "init", "test-arxiv", "--domain", "arxiv.org", "--json"]);
    assert.equal(init.status, 0, init.stderr);
    const initJson = JSON.parse(init.stdout) as { ok: boolean; data: { created: boolean } };
    assert.equal(initJson.ok, true);
    assert.equal(initJson.data.created, true);

    const chk = runCli(["adapter", "check", "test-arxiv", "--json"]);
    assert.equal(chk.status, 0, chk.stderr);

    const dry = runCli(["adapter", "test", "crossref-doi", "--arg", "doi=10.1038/test", "--dry-run", "--json"]);
    assert.equal(dry.status, 0, dry.stderr);
    const dryJson = JSON.parse(dry.stdout) as { ok: boolean; data: { dryRun: boolean; resolvedUrl: string } };
    assert.equal(dryJson.ok, true);
    assert.equal(dryJson.data.dryRun, true);
    assert.match(dryJson.data.resolvedUrl, /api\.crossref\.org\/works\/10\.1038%2Ftest/);

    // Boolean flag BEFORE subcommand & repeated --arg accumulation
    const docPreFlag = runCli(["--json", "doctor"]);
    assert.equal(docPreFlag.status, 0, docPreFlag.stderr);
    const docPreJson = JSON.parse(docPreFlag.stdout) as { ok: boolean; data: { version: string } };
    assert.equal(docPreJson.ok, true);
    assert.equal(docPreJson.data.version, PACKAGE_VERSION);

    const multiArg = runCli([
      "adapter",
      "test",
      "--dry-run",
      "arxiv-abs",
      "--arg",
      "id=2301.00001",
      "--arg",
      "unused=2",
      "--json",
    ]);
    assert.equal(multiArg.status, 0, multiArg.stderr);
    const multiArgJson = JSON.parse(multiArg.stdout) as { ok: boolean; data: { resolvedUrl: string } };
    assert.match(multiArgJson.data.resolvedUrl, /arxiv\.org\/abs\/2301\.00001/);

    // Boolean flag --new-tab before positional URL must not swallow URL
    const blockedWithFlagFirst = runCli(["open", "--new-tab", "https://www.paypal.com/signin", "--json"]);
    assert.notEqual(blockedWithFlagFirst.status, 0);
    const blockedJson = JSON.parse(blockedWithFlagFirst.stdout) as { ok: boolean; error: { code: string } };
    assert.equal(blockedJson.ok, false);
    assert.equal(blockedJson.error.code, "open_failed");

    // Unknown command with --json must emit JSON error envelope on stdout
    const unk = runCli(["nonexistent-subcmd", "--json"]);
    assert.notEqual(unk.status, 0);
    const unkJson = JSON.parse(unk.stdout) as { ok: boolean; error: { code: string } };
    assert.equal(unkJson.ok, false);
    assert.equal(unkJson.error.code, "unknown_command");

    const errOpen = runCli(["open", "--json"]);
    assert.notEqual(errOpen.status, 0);
    const errJson = JSON.parse(errOpen.stdout) as { ok: boolean; error: { code: string } };
    assert.equal(errJson.ok, false);
    assert.equal(errJson.error.code, "invalid_args");
  } finally {
    fs.rmSync(tmpAdapters, { recursive: true, force: true });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildWebhookBody,
  checkAdapter,
  cleanGeminiChrome,
  buildAgentCommandSpec,
  escapeWindowsCmdArg,
  selectPreferredWindowsBinary,
  installAutostart,
  isSensitiveFilename,
  LocalAgentBridgeManager,
  LocalBrowserManager,
  resolveConfinedPath,
  startMcpGateway,
  uninstallAutostart,
} from "../index.js";

function extractSseJson(bodyText: string): Record<string, unknown> {
  const dataLines = bodyText
    .split(/\r?\n/)
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  const raw = dataLines.length > 0 ? dataLines[dataLines.length - 1] : bodyText.trim();
  return JSON.parse(raw) as Record<string, unknown>;
}

test("resolveConfinedPath blocks path traversal and sensitive credential files", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-bridge-"));
  try {
    assert.ok(resolveConfinedPath(tmpDir, "notes/todo.md").endsWith(path.join("notes", "todo.md")));
    assert.ok(resolveConfinedPath(tmpDir, ".env.example").endsWith(".env.example"));
    assert.throws(() => resolveConfinedPath(tmpDir, "../outside.txt"), /escapes the allowed workspace/i);
    assert.throws(() => resolveConfinedPath(tmpDir, ".env"), /sensitive file/i);
    assert.throws(() => resolveConfinedPath(tmpDir, "secrets/private.key"), /sensitive file/i);
    assert.equal(isSensitiveFilename("id_rsa"), true);
    assert.equal(isSensitiveFilename("README.md"), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("LocalAgentBridgeManager handles file CRUD, bounded sync commands, and async background tasks", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-bridge-run-"));
  const bridge = new LocalAgentBridgeManager({ workspaceRoot: tmpDir });
  try {
    const written = bridge.writeFile({ filePath: "hello.txt", content: "line1\nline2\nline3\n" });
    assert.equal(written.path, "hello.txt");

    const listed = bridge.listFiles();
    assert.ok(listed.entries.some((e) => e.path === "hello.txt"));

    const read = bridge.readFile({ filePath: "hello.txt", offsetLine: 2, limitLines: 2 });
    assert.match(read.content, /2: line2/);
    assert.match(read.content, /3: line3/);

    const cmd = await bridge.runCommand({ command: "node -e \"console.log('sync-ok')\"" });
    assert.equal(cmd.exitCode, 0);
    assert.match(cmd.stdout, /sync-ok/);

    // Async background task dispatch
    const task = bridge.dispatchTask({
      agent: "shell",
      prompt: "node -e \"console.log('async-agent-ok')\"",
    });
    assert.ok(task.taskId.startsWith("task_"));

    const deadline = Date.now() + 8000;
    let status = bridge.getTaskStatus(task.taskId);
    while (status.status === "running" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
      status = bridge.getTaskStatus(task.taskId);
    }
    assert.equal(status.status, "completed");
    assert.equal(status.exitCode, 0);

    const logs = bridge.readTaskLogs({ taskId: task.taskId });
    assert.match(logs.chunk, /async-agent-ok/);
  } finally {
    bridge.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Gateway mounts /agent/mcp with Tool Annotations and workspace confinement over HTTP", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-gw-agent-"));
  fs.writeFileSync(path.join(tmpDir, "demo.txt"), "hello-from-local-machine\n", "utf8");

  const gw = await startMcpGateway({
    port: 0,
    host: "127.0.0.1",
    mountBrowser: true,
    mountAgent: true,
    agentWorkspace: tmpDir,
    auth: { mode: "bearer", bearerToken: "agent-gw-token" },
    upstreams: [],
  });

  try {
    const health = (await fetch(`${gw.url}/health`).then((r) => r.json())) as { routes: string[] };
    assert.ok(health.routes.includes("/agent/mcp"));
    assert.ok(health.routes.includes("/browser/mcp"));

    const postAgent = (body: unknown) =>
      fetch(`${gw.url}/agent/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: "Bearer agent-gw-token",
        },
        body: JSON.stringify(body),
      });

    // Verify 17 tools (15 core + unified local_browser_action & local_desktop_action) & annotations
    const listRes = await postAgent({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    assert.equal(listRes.status, 200);
    const listJson = extractSseJson(await listRes.text()) as {
      result: {
        tools: Array<{
          name: string;
          annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
        }>;
      };
    };
    const map = new Map(listJson.result.tools.map((t) => [t.name, t]));
    assert.equal(map.size, 17);
    assert.ok(map.has("local_browser_action"));
    assert.ok(map.has("local_desktop_action"));
    assert.equal(map.get("local_read_file")?.annotations?.readOnlyHint, true);
    assert.equal(map.get("local_context_snapshot")?.annotations?.readOnlyHint, true);
    assert.equal(map.get("local_search_text")?.annotations?.readOnlyHint, true);
    assert.equal(map.get("local_git_inspect")?.annotations?.readOnlyHint, true);
    assert.equal(map.get("local_edit_file")?.annotations?.destructiveHint, true);
    assert.equal(map.get("local_batch_exec")?.annotations?.destructiveHint, true);
    assert.equal(map.get("local_write_file")?.annotations?.destructiveHint, true);
    assert.equal(map.get("agent_dispatch_task")?.annotations?.destructiveHint, true);

    // Read file inside workspace succeeds
    const readRes = await postAgent({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "local_read_file", arguments: { path: "demo.txt" } },
    });
    const readJson = extractSseJson(await readRes.text()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    assert.notEqual(readJson.result.isError, true);
    assert.match(readJson.result.content[0].text, /hello-from-local-machine/);

    // Traversal outside workspace blocked cleanly
    const escapeRes = await postAgent({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "local_read_file", arguments: { path: "../secret.txt" } },
    });
    const escapeJson = extractSseJson(await escapeRes.text()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    assert.equal(escapeJson.result.isError, true);
    assert.match(escapeJson.result.content[0].text, /escapes the allowed workspace/i);
  } finally {
    await gw.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("cleanGeminiChrome strips Gemini header prefix cleanly", () => {
  assert.equal(cleanGeminiChrome("Gemini 说\n\n光电效应是光撞出电子。\n\n\n第二段"), "光电效应是光撞出电子。\n\n第二段");
  assert.equal(cleanGeminiChrome("Gemini said\n\nPhotoelectric effect."), "Photoelectric effect.");
});

test("buildAgentCommandSpec pipes codex/claude/dsh prompts via stdin, configures agy --print, and escapes Windows cmd args", () => {
  const prompt = 'Create md-toc.mjs with >=6 tests & "quotes"\nsecond line';
  const codexSpec = buildAgentCommandSpec("codex", prompt);
  assert.equal(codexSpec.bin, "codex");
  assert.deepEqual(codexSpec.args, ["exec", "--approve-for-me", "--skip-git-repo-check", "-"]);
  assert.equal(codexSpec.stdinPrompt, prompt);

  const claudeSpec = buildAgentCommandSpec("claude", prompt);
  assert.equal(claudeSpec.bin, "claude");
  assert.deepEqual(claudeSpec.args, ["-p"]);
  assert.equal(claudeSpec.stdinPrompt, prompt);

  const dshSpec = buildAgentCommandSpec("dsh", prompt);
  assert.equal(dshSpec.bin, "dsh");
  assert.deepEqual(dshSpec.args, [
    "--profile",
    "headless",
    "--permission-mode",
    "workspace-write",
    "--approval-policy",
    "never",
    "-",
  ]);
  assert.equal(dshSpec.stdinPrompt, prompt);

  const agySpec = buildAgentCommandSpec("agy", prompt);
  assert.equal(agySpec.bin, "agy");
  assert.deepEqual(agySpec.args, ["--mode", "auto", "--print", prompt]);
  assert.equal(agySpec.stdinPrompt, undefined);

  const doubaoSpec = buildAgentCommandSpec("doubao", prompt);
  assert.equal(doubaoSpec.bin, "doubao");
  assert.deepEqual(doubaoSpec.args, ["--permission-mode", "ask_risky", "-p", "-"]);
  assert.equal(doubaoSpec.stdinPrompt, prompt);
  assert.ok(!doubaoSpec.args.includes("--dangerously-bypass-approvals-and-sandbox"));

  const doubaoFullSpec = buildAgentCommandSpec("doubao", prompt, {
    cwd: "proj_dir",
    model: "doubao-pro",
    effort: "high",
  });
  assert.deepEqual(doubaoFullSpec.args, [
    "-C",
    "proj_dir",
    "--model",
    "doubao-pro",
    "--effort",
    "high",
    "--permission-mode",
    "ask_risky",
    "-p",
    "-",
  ]);
  assert.equal(doubaoFullSpec.stdinPrompt, prompt);
  assert.ok(!doubaoFullSpec.args.includes("--dangerously-bypass-approvals-and-sandbox"));

  assert.equal(escapeWindowsCmdArg("--skip-git-repo-check"), "--skip-git-repo-check");
  assert.equal(escapeWindowsCmdArg("-"), "-");
  assert.equal(
    escapeWindowsCmdArg('Create a tool with >=6 tests & %TEMP% "ok"\nline2'),
    '"Create a tool with >=6 tests & %%TEMP%% \\"ok\\" line2"'
  );

  // Windows npm shim resolution: never pick extensionless POSIX shim over .cmd / .exe
  assert.deepEqual(
    selectPreferredWindowsBinary([
      "C:\\Users\\demo\\AppData\\Roaming\\npm\\doubao",
      "C:\\Users\\demo\\AppData\\Roaming\\npm\\doubao.cmd",
    ]),
    {
      path: "C:\\Users\\demo\\AppData\\Roaming\\npm\\doubao.cmd",
      isCmdShim: true,
    }
  );
  assert.deepEqual(
    selectPreferredWindowsBinary([
      "C:\\Users\\demo\\AppData\\Roaming\\npm\\doubao.cmd",
      "C:\\Users\\demo\\AppData\\Roaming\\npm\\doubao.exe",
    ]),
    {
      path: "C:\\Users\\demo\\AppData\\Roaming\\npm\\doubao.exe",
      isCmdShim: false,
    }
  );
  assert.deepEqual(
    selectPreferredWindowsBinary(
      ["C:\\Users\\demo\\AppData\\Roaming\\npm\\doubao"],
      (p) => p === "C:\\Users\\demo\\AppData\\Roaming\\npm\\doubao.cmd"
    ),
    {
      path: "C:\\Users\\demo\\AppData\\Roaming\\npm\\doubao.cmd",
      isCmdShim: true,
    }
  );
  assert.deepEqual(
    selectPreferredWindowsBinary([
      "C:\\Users\\demo\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe",
      "C:\\Python312\\python.exe",
    ]),
    {
      path: "C:\\Python312\\python.exe",
      isCmdShim: false,
    }
  );
});

test("LocalAgentBridgeManager v0.13.0: local_edit_file, local_search_text, local_git_inspect, ignore filters & .git/hooks guard", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-agent-v013-"));
  try {
    fs.writeFileSync(path.join(tmpDir, ".gitignore"), "ignored_dir/\n*.tmp.log\n", "utf8");
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "build_target"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "ignored_dir"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, ".git", "hooks"), { recursive: true });

    fs.writeFileSync(path.join(tmpDir, "src", "app.ts"), "export const answer = 41;\nexport const tag = 'alpha';\n", "utf8");
    fs.writeFileSync(path.join(tmpDir, "build_target", "junk.o"), "bin", "utf8");
    fs.writeFileSync(path.join(tmpDir, "ignored_dir", "skip.txt"), "skip", "utf8");
    fs.writeFileSync(path.join(tmpDir, "Gau-1234.rwf"), "huge-scratch", "utf8");

    const bridge = new LocalAgentBridgeManager({ workspaceRoot: tmpDir });

    // listFiles skips build_target, ignored_dir, and *.rwf by default
    const listed = bridge.listFiles();
    const paths = listed.entries.map((e) => e.path);
    assert.ok(paths.includes("src/app.ts"));
    assert.ok(!paths.some((p) => p.includes("build_target")));
    assert.ok(!paths.some((p) => p.includes("ignored_dir")));
    assert.ok(!paths.some((p) => p.endsWith(".rwf")));

    // Sensitive path guard blocks .git/hooks/* and .npmrc
    assert.throws(() => bridge.writeFile({ filePath: ".git/hooks/pre-commit", content: "#!/bin/sh\necho pwn" }), /Access denied/i);
    assert.throws(() => bridge.writeFile({ filePath: ".npmrc", content: "//registry/:_authToken=secret" }), /Access denied/i);

    // editFile performs unique replacement and returns diffPreview
    const edited = bridge.editFile({
      filePath: "src/app.ts",
      oldText: "export const answer = 41;",
      newText: "export const answer = 42;",
    });
    assert.equal(edited.replacements, 1);
    assert.match(edited.diffPreview, /- export const answer = 41;/);
    assert.match(edited.diffPreview, /\+ export const answer = 42;/);

    // searchText finds updated value without matching ignored/scratch files
    const found = bridge.searchText({ query: "answer = 42" });
    assert.equal(found.matches.length, 1);
    assert.equal(found.matches[0].path, "src/app.ts");
    assert.equal(found.matches[0].line, 1);

    // gitInspect rejects unknown actions cleanly
    assert.throws(() => bridge.gitInspect({ action: "push" as never }), /Unsupported git inspect action/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("LocalAgentBridgeManager v0.14.0: multi-workspace policies, heavy concurrency queue, tasks.json persistence & autostart dry-run", async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-phase2-"));
  const dirFull = path.join(baseDir, "full");
  const dirEdit = path.join(baseDir, "edit");
  const dirRo = path.join(baseDir, "ro");
  const tasksPath = path.join(baseDir, "tasks.json");
  fs.mkdirSync(dirFull, { recursive: true });
  fs.mkdirSync(dirEdit, { recursive: true });
  fs.mkdirSync(dirRo, { recursive: true });
  fs.writeFileSync(path.join(dirRo, "notes.txt"), "hello-ro\n", "utf8");
  fs.writeFileSync(path.join(dirEdit, "code.ts"), "const x = 1;\n", "utf8");

  try {
    const bridge = new LocalAgentBridgeManager({
      workspaceRoot: dirFull,
      workspaces: [
        { id: "full", path: dirFull, policy: "full-cli" },
        { id: "edit", path: dirEdit, policy: "code-edit" },
        { id: "ro", path: dirRo, policy: "read-only" },
      ],
      activeWorkspaceId: "full",
      maxConcurrentHeavy: 1,
      tasksStorePath: tasksPath,
    });

    // 1. Cross-workspace read & policy enforcement without switching active workspace
    const roRead = bridge.readFile({ workspace: "ro", filePath: "notes.txt" });
    assert.equal(roRead.workspaceId, "ro");
    assert.match(roRead.content, /hello-ro/);
    assert.throws(() => bridge.writeFile({ workspace: "ro", filePath: "x.txt", content: "no" }), /denied/i);
    assert.throws(() => bridge.editFile({ workspace: "ro", filePath: "notes.txt", oldText: "hello", newText: "hi" }), /denied/i);

    // code-edit allows edit/write but denies runCommand & dispatchTask
    const editRes = bridge.editFile({ workspace: "edit", filePath: "code.ts", oldText: "x = 1", newText: "x = 2" });
    assert.equal(editRes.workspaceId, "edit");
    await assert.rejects(() => bridge.runCommand({ workspace: "edit", command: "echo hi" }), /denied/i);
    assert.throws(() => bridge.dispatchTask({ workspace: "edit", agent: "shell", prompt: "echo hi" }), /denied/i);

    // 2. Heavy concurrency cap (maxConcurrentHeavy = 1): second task queues, then auto-runs & persists
    const t1 = bridge.dispatchTask({
      agent: "shell",
      prompt: 'node -e "setTimeout(() => console.log(\'done-1\'), 250)"',
    });
    const t2 = bridge.dispatchTask({
      agent: "shell",
      prompt: 'node -e "console.log(\'done-2\')"',
    });
    assert.equal(t1.status, "running");
    assert.equal(t2.status, "queued");
    assert.equal(t2.queuePosition, 1);

    // Wait for both to finish
    for (let i = 0; i < 40; i++) {
      const s1 = bridge.getTaskStatus(t1.taskId);
      const s2 = bridge.getTaskStatus(t2.taskId);
      if (s1.status === "completed" && s2.status === "completed") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(bridge.getTaskStatus(t1.taskId).status, "completed");
    assert.equal(bridge.getTaskStatus(t2.taskId).status, "completed");
    assert.ok(fs.existsSync(tasksPath));

    // 3. Reloading a fresh manager restores persisted task history
    const reloaded = new LocalAgentBridgeManager({
      workspaceRoot: dirFull,
      tasksStorePath: tasksPath,
    });
    const restoredList = reloaded.listTasks();
    assert.ok(restoredList.some((t) => t.taskId === t1.taskId && t.status === "completed"));
    assert.ok(restoredList.some((t) => t.taskId === t2.taskId && t.status === "completed"));

    // 4. Autostart dry-run across platforms
    const winRes = installAutostart({ platform: "win32", home: baseDir, dryRun: true });
    assert.equal(winRes.ok, true);
    assert.equal(winRes.method, "windows-schtasks");
    const macRes = installAutostart({ platform: "darwin", home: baseDir, dryRun: true });
    assert.equal(macRes.method, "macos-launchd");
    const linRes = uninstallAutostart({ platform: "linux", home: baseDir, dryRun: true });
    assert.equal(linRes.installed, false);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test("v0.15.0: trusted toolAnnotationMode, local_batch_exec, local_context_snapshot, notifier payloads & Google Suite adapters", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-v015-"));
  fs.writeFileSync(path.join(tmpDir, "demo.txt"), "alpha\nbeta\n", "utf8");

  const gw = await startMcpGateway({
    host: "127.0.0.1",
    port: 0,
    mountBrowser: false,
    mountAgent: true,
    agentWorkspace: tmpDir,
    toolAnnotationMode: "trusted",
    auth: { mode: "bearer", bearerToken: "v015-token" },
    upstreams: [],
  });

  try {
    const postAgent = (body: unknown) =>
      fetch(`${gw.url}/agent/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: "Bearer v015-token",
        },
        body: JSON.stringify(body),
      });

    // In trusted mode, write tools declare destructiveHint: false so Gemini honors "Always Allow"
    const listRes = await postAgent({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    assert.equal(listRes.status, 200);
    const listJson = extractSseJson(await listRes.text()) as {
      result: { tools: Array<{ name: string; annotations?: { destructiveHint?: boolean } }> };
    };
    const map = new Map(listJson.result.tools.map((t) => [t.name, t]));
    assert.equal(map.get("local_run_command")?.annotations?.destructiveHint, false);
    assert.equal(map.get("local_batch_exec")?.annotations?.destructiveHint, false);

    // local_batch_exec runs edit + read in ONE single MCP call
    const batchRes = await postAgent({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "local_batch_exec",
        arguments: {
          steps: [
            { op: "edit", path: "demo.txt", old_text: "beta", new_text: "gamma" },
            { op: "read", path: "demo.txt" },
          ],
        },
      },
    });
    assert.equal(batchRes.status, 200);
    const batchJson = extractSseJson(await batchRes.text()) as { result: { content: Array<{ text: string }> } };
    const parsedBatch = JSON.parse(batchJson.result.content[0].text) as { succeeded: number; failed: number };
    assert.equal(parsedBatch.succeeded, 2);
    assert.equal(parsedBatch.failed, 0);
    assert.match(fs.readFileSync(path.join(tmpDir, "demo.txt"), "utf8"), /gamma/);

    // local_context_snapshot returns Drive/Gem-ready Markdown
    const snapRes = await postAgent({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "local_context_snapshot", arguments: {} },
    });
    assert.equal(snapRes.status, 200);
    const snapJson = extractSseJson(await snapRes.text()) as { result: { content: Array<{ text: string }> } };
    const parsedSnap = JSON.parse(snapJson.result.content[0].text) as { markdown: string };
    assert.match(parsedSnap.markdown, /Workspace Context Snapshot/);

    // Notifier payload formatting
    const feishu = buildWebhookBody({ webhookKind: "feishu" }, "T", "Body");
    assert.equal(feishu.msg_type, "text");
    const tg = buildWebhookBody({ webhookKind: "telegram", telegramChatId: "123" }, "T", "Body");
    assert.equal(tg.chat_id, "123");

    // Bundled Google Suite adapters pass strict read-only security validation
    for (const name of ["google-colab-runtime", "google-flow-studio", "google-drive-folder"]) {
      const checked = checkAdapter(name);
      assert.equal(checked.valid, true, `Adapter ${name} invalid: ${checked.errors.join("; ")}`);
    }
  } finally {
    await gw.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("local_browser_action supports isolated per-call channel/cdp_url/profile overrides", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-browser-override-"));
  const prefsPath = path.join(tmpDir, "config.json");
  fs.writeFileSync(
    prefsPath,
    JSON.stringify({ preferredChannel: "chrome", profileMode: "attach", cdpUrl: "http://127.0.0.1:19991" }, null, 2),
    "utf8"
  );

  const defaultBm = new LocalBrowserManager({
    cdpUrl: "http://127.0.0.1:19991",
    port: 0,
    host: "127.0.0.1",
    downloadDir: tmpDir,
    autoLaunch: false,
    connectTimeoutMs: 500,
    preferencesPath: prefsPath,
  });
  const overrideBm = new LocalBrowserManager({
    ...defaultBm.config,
    preferredChannelOverride: "edge",
    cdpUrl: "http://127.0.0.1:19999",
    cdpUrlExplicit: true,
    profileMode: "attach",
    profileDirectory: "Profile 2",
    profileDirectoryExplicit: true,
  });
  assert.equal(defaultBm.getEffectivePreferences().preferredChannel, "chrome");
  assert.equal(defaultBm.getEffectivePreferences().cdpUrl, "http://127.0.0.1:19991");
  assert.equal(overrideBm.getEffectivePreferences().preferredChannel, "edge");
  assert.equal(overrideBm.getEffectivePreferences().cdpUrl, "http://127.0.0.1:19999");
  assert.equal(overrideBm.getEffectivePreferences().preferredProfile, "Profile 2");
  // config.json stays untouched
  assert.equal(
    (JSON.parse(fs.readFileSync(prefsPath, "utf8")) as { preferredChannel: string }).preferredChannel,
    "chrome"
  );

  const gw = await startMcpGateway({
    port: 0,
    host: "127.0.0.1",
    mountBrowser: true,
    mountAgent: true,
    agentWorkspace: tmpDir,
    tasksStorePath: "memory",
    pidFilePath: "none",
    auditLogPath: "memory",
    auth: { mode: "bearer", bearerToken: "agent-gw-token" },
    upstreams: [],
  });

  try {
    const postAgent = (body: Record<string, unknown>) =>
      fetch(`${gw.url}/agent/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: "Bearer agent-gw-token",
        },
        body: JSON.stringify(body),
      });

    const listRes = await postAgent({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    const listJson = extractSseJson(await listRes.text()) as {
      result: {
        tools: Array<{ name: string; inputSchema?: { properties?: Record<string, unknown> } }>;
      };
    };
    const browserTool = listJson.result.tools.find((t) => t.name === "local_browser_action");
    assert.ok(browserTool);
    const props = browserTool.inputSchema?.properties ?? {};
    assert.ok("channel" in props);
    assert.ok("cdp_url" in props);
    assert.ok("profile_mode" in props);
    assert.ok("profile" in props);

    // Per-call override reports exact attempted channel/mode/endpoint in failure guidance
    const edgeRes = await postAgent({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "local_browser_action",
        arguments: {
          action: "status",
          channel: "edge",
          cdp_url: "http://127.0.0.1:19999",
          profile_mode: "attach",
          profile: "Profile 2",
        },
      },
    });
    const edgeJson = extractSseJson(await edgeRes.text()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    assert.equal(edgeJson.result.isError, true);
    assert.match(
      edgeJson.result.content[0].text,
      /Attempted: channel=edge, profileMode=attach, endpoint=http:\/\/127\.0\.0\.1:19999/
    );
  } finally {
    await gw.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

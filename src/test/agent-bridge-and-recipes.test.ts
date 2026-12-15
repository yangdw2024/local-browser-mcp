import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  cleanGeminiChrome,
  buildAgentCommandSpec,
  escapeWindowsCmdArg,
  isSensitiveFilename,
  LocalAgentBridgeManager,
  resolveConfinedPath,
  startMcpGateway,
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

    // Verify 13 tools & readOnlyHint / destructiveHint annotations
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
    assert.equal(map.size, 13);
    assert.equal(map.get("local_read_file")?.annotations?.readOnlyHint, true);
    assert.equal(map.get("local_search_text")?.annotations?.readOnlyHint, true);
    assert.equal(map.get("local_git_inspect")?.annotations?.readOnlyHint, true);
    assert.equal(map.get("local_edit_file")?.annotations?.destructiveHint, true);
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

  assert.equal(escapeWindowsCmdArg("--skip-git-repo-check"), "--skip-git-repo-check");
  assert.equal(escapeWindowsCmdArg("-"), "-");
  assert.equal(
    escapeWindowsCmdArg('Create a tool with >=6 tests & %TEMP% "ok"\nline2'),
    '"Create a tool with >=6 tests & %%TEMP%% \\"ok\\" line2"'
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

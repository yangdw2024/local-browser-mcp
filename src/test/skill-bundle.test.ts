import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  apply,
  DSH_BUNDLED_SKILL_RANK,
  installBundledSkills,
  listBundledSkills,
  readBundledSkill,
  type DshHostContext,
  type DshSkillProvider,
} from "../index.js";

test("bundled gemini-local-control skill parses cleanly with valid frontmatter", () => {
  const skills = listBundledSkills();
  assert.ok(skills.length >= 1, "expected at least one bundled skill");
  const gemini = readBundledSkill("gemini-local-control");
  assert.ok(gemini, "expected gemini-local-control skill");
  assert.equal(gemini.name, "gemini-local-control");
  assert.match(gemini.description, /Gemini/i);
  assert.match(gemini.content, /\/agent\/mcp/);
  assert.match(gemini.content, /cloudflared/i);
});

test("DSH host apply() registers bundled skill provider with ctx.skills", async () => {
  let registeredProvider: DshSkillProvider | null = null;
  let disposed = false;

  const mockCtx: DshHostContext = {
    inject(deps, callback) {
      if (deps.includes("skills")) {
        callback({
          inject: mockCtx.inject,
          effect(fn) {
            const cleanup = fn();
            if (typeof cleanup === "function") {
              cleanup();
            }
          },
          skills: {
            registerProvider(factory) {
              registeredProvider = factory({ invalidate: () => {} });
              return () => {
                disposed = true;
              };
            },
          },
        });
      }
    },
    effect() {},
  };

  apply(mockCtx);
  assert.ok(registeredProvider, "expected apply() to register a DSH skill provider");
  assert.equal(disposed, true);

  const provider = registeredProvider as DshSkillProvider;
  assert.equal(provider.name, "local-browser-mcp");

  const listed = await provider.list({});
  assert.equal(listed.complete, true);
  const candidate = listed.candidates.find((c) => c.name === "gemini-local-control");
  assert.ok(candidate, "expected gemini-local-control in DSH skill catalog");
  assert.equal(candidate.rank, DSH_BUNDLED_SKILL_RANK);
  assert.equal(candidate.source, "bundled");
  assert.equal(candidate.invocation.modelInvocable, true);
  assert.equal(candidate.invocation.userInvocable, true);

  const loaded = await provider.get(candidate, {});
  assert.ok(loaded);
  assert.equal(loaded.name, "gemini-local-control");
  assert.match(loaded.content, /控制权反转/);
});

test("installBundledSkills copies skill to dsh and agents directories and backs up modified files", () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-skill-inst-"));
  try {
    const first = installBundledSkills({ target: "all", homeDir: tmpHome });
    assert.equal(first.length, 2);
    for (const item of first) {
      assert.equal(fs.existsSync(item.destinationFile), true);
      assert.equal(item.backupPath, undefined);
    }

    // Modify one destination file and re-install to verify backup-first safety
    const dshSkillFile = first.find((r) => r.target === "dsh")!.destinationFile;
    fs.writeFileSync(dshSkillFile, "custom-modified-content", "utf8");

    const second = installBundledSkills({ target: "dsh", homeDir: tmpHome });
    assert.equal(second.length, 1);
    assert.ok(second[0].backupPath && fs.existsSync(second[0].backupPath));
    assert.equal(fs.readFileSync(second[0].backupPath, "utf8"), "custom-modified-content");
    assert.match(fs.readFileSync(dshSkillFile, "utf8"), /name:\s*gemini-local-control/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

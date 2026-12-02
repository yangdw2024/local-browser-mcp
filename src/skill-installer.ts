import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Matches @deepseek-ai/dsh-skill BUNDLED_SKILL_RANK */
export const DSH_BUNDLED_SKILL_RANK = 600;

export interface ParsedSkillDocument {
  name: string;
  description: string;
  content: string;
  directory: string;
  filePath: string;
}

export type SkillInstallTarget = "dsh" | "agents" | "all";

export interface SkillInstallResult {
  skillName: string;
  target: "dsh" | "agents";
  destinationDir: string;
  destinationFile: string;
  backupPath?: string;
}

export interface DshSkillCandidate {
  name: string;
  description: string;
  invocation: {
    modelInvocable: boolean;
    userInvocable: boolean;
  };
  provider: string;
  source: "bundled";
  rank: number;
  resourceBase: {
    kind: "directory";
    path: string;
  };
  locator: string;
}

export interface DshSkillProvider {
  name: string;
  list(options?: { cwd?: string; signal?: AbortSignal }): Promise<{
    candidates: DshSkillCandidate[];
    complete: boolean;
  }>;
  get(
    candidate: DshSkillCandidate,
    options?: { signal?: AbortSignal }
  ): Promise<(Omit<DshSkillCandidate, "rank" | "locator"> & { content: string }) | undefined>;
}

export interface DshSkillsService {
  registerProvider(
    factory: (control: { invalidate: () => void; signal?: AbortSignal }) => DshSkillProvider
  ): (() => void) | void;
}

export function getBundledSkillsRoot(customRoot?: string): string {
  if (customRoot) return path.resolve(customRoot);
  return fileURLToPath(new URL("../skills", import.meta.url));
}

/**
 * Parse YAML frontmatter (`name` and `description`) from a SKILL.md document without external YAML deps.
 */
export function parseSkillMarkdown(raw: string, filePath: string): ParsedSkillDocument {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!match?.[1]) {
    throw new Error(`Skill file "${filePath}" is missing YAML frontmatter.`);
  }

  const frontmatter = match[1];
  const fields: Record<string, string> = {};
  const lines = frontmatter.split(/\r?\n/);
  let currentKey: string | null = null;

  for (const line of lines) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (kv) {
      currentKey = kv[1].trim();
      let val = kv[2].trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      fields[currentKey] = val;
    } else if (currentKey && /^\s+/.test(line)) {
      fields[currentKey] = `${fields[currentKey]} ${line.trim()}`.trim();
    }
  }

  const name = (fields.name || path.basename(path.dirname(filePath))).trim();
  const description = (fields.description || "").trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new Error(`Invalid kebab-case skill name "${name}" in "${filePath}".`);
  }
  if (!description) {
    throw new Error(`Skill file "${filePath}" is missing a non-empty description.`);
  }

  return {
    name,
    description,
    content: raw.slice(match[0].length).trim(),
    directory: path.dirname(filePath),
    filePath,
  };
}

export function listBundledSkills(skillsRoot?: string): ParsedSkillDocument[] {
  const root = getBundledSkillsRoot(skillsRoot);
  if (!fs.existsSync(root)) return [];

  const entries = fs.readdirSync(root, { withFileTypes: true });
  const results: ParsedSkillDocument[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(root, entry.name, "SKILL.md");
    if (!fs.existsSync(skillFile)) continue;
    const raw = fs.readFileSync(skillFile, "utf8");
    results.push(parseSkillMarkdown(raw, skillFile));
  }
  return results.sort((a, b) => a.name.localeCompare(b.name));
}

export function readBundledSkill(skillName: string, skillsRoot?: string): ParsedSkillDocument | null {
  const root = getBundledSkillsRoot(skillsRoot);
  const skillFile = path.join(root, skillName, "SKILL.md");
  if (!fs.existsSync(skillFile)) return null;
  const raw = fs.readFileSync(skillFile, "utf8");
  return parseSkillMarkdown(raw, skillFile);
}

function copyDirectoryRecursive(srcDir: string, dstDir: string): void {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

export function resolveSkillTargetDirs(
  target: SkillInstallTarget = "all",
  opts: { homeDir?: string; dshSkillsDir?: string; agentsSkillsDir?: string } = {}
): Array<{ target: "dsh" | "agents"; dir: string }> {
  const home = opts.homeDir ?? os.homedir();
  const dshDir = opts.dshSkillsDir ?? path.join(home, ".dsh", "skills");
  const agentsDir = opts.agentsSkillsDir ?? path.join(home, ".agents", "skills");

  if (target === "dsh") return [{ target: "dsh", dir: dshDir }];
  if (target === "agents") return [{ target: "agents", dir: agentsDir }];
  return [
    { target: "dsh", dir: dshDir },
    { target: "agents", dir: agentsDir },
  ];
}

export function installBundledSkills(opts: {
  target?: SkillInstallTarget;
  skillsRoot?: string;
  homeDir?: string;
  dshSkillsDir?: string;
  agentsSkillsDir?: string;
} = {}): SkillInstallResult[] {
  const skills = listBundledSkills(opts.skillsRoot);
  if (skills.length === 0) {
    throw new Error(`No bundled skills found under ${getBundledSkillsRoot(opts.skillsRoot)}`);
  }

  const targets = resolveSkillTargetDirs(opts.target ?? "all", opts);
  const results: SkillInstallResult[] = [];

  for (const { target, dir } of targets) {
    for (const skill of skills) {
      const destDir = path.join(dir, skill.name);
      const destFile = path.join(destDir, "SKILL.md");
      let backupPath: string | undefined;

      if (fs.existsSync(destFile)) {
        const existing = fs.readFileSync(destFile, "utf8");
        const incoming = fs.readFileSync(skill.filePath, "utf8");
        if (existing !== incoming) {
          backupPath = `${destFile}.bak.${Date.now()}`;
          fs.copyFileSync(destFile, backupPath);
        }
      }

      copyDirectoryRecursive(skill.directory, destDir);
      results.push({
        skillName: skill.name,
        target,
        destinationDir: destDir,
        destinationFile: destFile,
        ...(backupPath ? { backupPath } : {}),
      });
    }
  }

  return results;
}

/**
 * Register bundled skills into DSH's native `ctx.skills` provider registry so installing
 * the `local-browser-mcp` bundle exposes them automatically without manual file copies.
 */
export function registerBundledSkillsWithDsh(
  skillsService: DshSkillsService,
  opts: { skillsRoot?: string; providerName?: string } = {}
): () => void {
  const providerName = opts.providerName ?? "local-browser-mcp";
  const skillsRoot = getBundledSkillsRoot(opts.skillsRoot);

  const dispose = skillsService.registerProvider((control) => ({
    name: providerName,
    async list() {
      const docs = listBundledSkills(skillsRoot);
      const candidates: DshSkillCandidate[] = docs.map((doc) => ({
        name: doc.name,
        description: doc.description,
        invocation: {
          modelInvocable: true,
          userInvocable: true,
        },
        provider: providerName,
        source: "bundled",
        rank: DSH_BUNDLED_SKILL_RANK,
        resourceBase: {
          kind: "directory",
          path: doc.directory.split(path.sep).join("/"),
        },
        locator: doc.filePath,
      }));
      return { candidates, complete: true };
    },
    async get(candidate) {
      const doc = readBundledSkill(candidate.name, skillsRoot);
      if (!doc) {
        control.invalidate();
        return undefined;
      }
      const { rank: _rank, locator: _locator, ...summary } = candidate;
      return {
        ...summary,
        content: doc.content,
      };
    },
  }));

  return typeof dispose === "function" ? dispose : () => {};
}

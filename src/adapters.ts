import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateUrlPolicy, getDefaultSecurityPolicy, sanitizeUntrustedWebText } from "./security.js";
import type { LocalBrowserManager } from "./cdp-client.js";
import type { SecurityPolicyConfig } from "./types.js";

export interface SiteAdapterSpec {
  name: string;
  version: string;
  description: string;
  domain: string;
  allowedHosts: string[];
  readOnly: boolean;
  mode: "fetch-json" | "cdp-extract";
  urlTemplate: string;
  extract: Record<string, string>;
  sampleArgs?: Record<string, string>;
}

export interface AdapterValidationResult {
  valid: boolean;
  name?: string;
  errors: string[];
  warnings: string[];
  sampleUrl?: string;
  policyTier?: string;
  spec?: SiteAdapterSpec;
}

const ADAPTER_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function getAdaptersDir(customDir?: string): string {
  if (customDir && customDir.trim()) {
    return path.resolve(customDir.trim());
  }
  const envDir = (process.env.LOCAL_BROWSER_ADAPTERS_DIR || "").trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  return path.join(os.homedir(), ".local-browser-mcp", "adapters");
}

export function getBundledAdaptersDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "adapters");
}

export function assertValidAdapterName(raw: string): string {
  const clean = (raw || "").trim();
  if (!ADAPTER_NAME_RE.test(clean)) {
    throw new Error(
      `Invalid adapter name "${raw}". Must match ^[a-z0-9][a-z0-9_-]{0,63}$ (no slashes or '..').`
    );
  }
  return clean;
}

export function renderUrlTemplate(template: string, args: Record<string, string> = {}): string {
  return template.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (_m, key: string) => {
    const val = args[key];
    if (val === undefined || val === "") {
      return "sample";
    }
    return encodeURIComponent(String(val));
  });
}

function resolveDotPath(obj: unknown, dotPath: string): unknown {
  const parts = dotPath.split(".").filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (Number.isInteger(idx) && idx >= 0 && idx < cur.length) {
        cur = cur[idx];
      } else {
        cur = cur.map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>)[part] : undefined));
      }
      continue;
    }
    if (typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[part];
      continue;
    }
    return undefined;
  }
  return cur;
}

function sanitizeExtractedValue(raw: unknown, origin: string): unknown {
  if (typeof raw === "string") {
    return sanitizeUntrustedWebText(raw, origin, 4000).sanitizedText;
  }
  if (Array.isArray(raw)) {
    return raw.slice(0, 50).map((item) => sanitizeExtractedValue(item, origin));
  }
  if (raw && typeof raw === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = sanitizeExtractedValue(v, origin);
    }
    return out;
  }
  return raw;
}

export function validateAdapterSpec(
  rawSpec: unknown,
  policy: SecurityPolicyConfig = getDefaultSecurityPolicy()
): AdapterValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!rawSpec || typeof rawSpec !== "object" || Array.isArray(rawSpec)) {
    return { valid: false, errors: ["Adapter JSON must be an object."], warnings };
  }
  const obj = rawSpec as Record<string, unknown>;

  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!ADAPTER_NAME_RE.test(name)) {
    errors.push(`Invalid "name": must match ^[a-z0-9][a-z0-9_-]{0,63}$.`);
  }

  const version = typeof obj.version === "string" ? obj.version.trim() : "1.0.0";
  const description = typeof obj.description === "string" ? obj.description.trim() : "";
  if (!description) {
    warnings.push("Missing recommended 'description' field.");
  }

  if (obj.readOnly !== true) {
    errors.push(`Adapter must declare "readOnly": true (write/mutation adapters are not permitted).`);
  }

  const mode = obj.mode === "fetch-json" || obj.mode === "cdp-extract" ? obj.mode : null;
  if (!mode) {
    errors.push(`Invalid "mode": must be "fetch-json" or "cdp-extract".`);
  }

  const urlTemplate = typeof obj.urlTemplate === "string" ? obj.urlTemplate.trim() : "";
  if (!/^https?:\/\//i.test(urlTemplate)) {
    errors.push(`Invalid "urlTemplate": must start with http:// or https://.`);
  }

  const allowedHosts = Array.isArray(obj.allowedHosts)
    ? obj.allowedHosts.map((h) => String(h).trim().toLowerCase()).filter(Boolean)
    : [];
  if (allowedHosts.length === 0) {
    errors.push(`Adapter must specify non-empty "allowedHosts" array.`);
  }

  const sampleArgs: Record<string, string> = {};
  if (obj.sampleArgs && typeof obj.sampleArgs === "object" && !Array.isArray(obj.sampleArgs)) {
    for (const [k, v] of Object.entries(obj.sampleArgs as Record<string, unknown>)) {
      sampleArgs[k] = String(v);
    }
  }

  let sampleUrl = "";
  let policyTier = "";
  if (/^https?:\/\//i.test(urlTemplate)) {
    sampleUrl = renderUrlTemplate(urlTemplate, sampleArgs);
    try {
      const parsed = new URL(sampleUrl);
      const host = parsed.hostname.toLowerCase();
      if (allowedHosts.length > 0 && !allowedHosts.some((ah) => host === ah || host.endsWith("." + ah))) {
        errors.push(`urlTemplate host "${host}" is not listed in allowedHosts [${allowedHosts.join(", ")}].`);
      }
      const evalRes = evaluateUrlPolicy(sampleUrl, policy);
      policyTier = evalRes.tier;
      if (!evalRes.allowed) {
        errors.push(`URL blocked by security policy (${evalRes.tier}): ${evalRes.reason ?? sampleUrl}`);
      }
    } catch {
      errors.push(`Could not parse rendered sample URL "${sampleUrl}".`);
    }
  }

  const extract: Record<string, string> = {};
  if (!obj.extract || typeof obj.extract !== "object" || Array.isArray(obj.extract)) {
    errors.push(`Adapter must define an "extract" object mapping field names to CSS selectors or dot-paths.`);
  } else {
    for (const [k, v] of Object.entries(obj.extract as Record<string, unknown>)) {
      if (typeof v !== "string" || !v.trim()) {
        errors.push(`extract["${k}"] must be a non-empty string.`);
      } else if (/function\s*\(|=>|eval\s*\(|<script/i.test(v)) {
        errors.push(`extract["${k}"] contains forbidden executable code pattern.`);
      } else {
        extract[k] = v.trim();
      }
    }
    if (Object.keys(extract).length === 0) {
      errors.push(`"extract" must contain at least one field.`);
    }
  }

  const domain = typeof obj.domain === "string" && obj.domain.trim() ? obj.domain.trim().toLowerCase() : allowedHosts[0] ?? "";
  const spec: SiteAdapterSpec = {
    name,
    version,
    description,
    domain,
    allowedHosts,
    readOnly: true,
    mode: mode ?? "cdp-extract",
    urlTemplate,
    extract,
    sampleArgs,
  };

  return {
    valid: errors.length === 0,
    name,
    errors,
    warnings,
    sampleUrl,
    policyTier,
    spec: errors.length === 0 ? spec : undefined,
  };
}

function readAdaptersFromDir(dir: string, source: "user" | "bundled"): Array<{
  name: string;
  source: "user" | "bundled";
  filePath: string;
  spec?: SiteAdapterSpec;
  parseError?: string;
}> {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const out: Array<{
    name: string;
    source: "user" | "bundled";
    filePath: string;
    spec?: SiteAdapterSpec;
    parseError?: string;
  }> = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
    const fp = path.join(dir, ent.name);
    const fallbackName = ent.name.replace(/\.json$/i, "");
    try {
      const raw = JSON.parse(fs.readFileSync(fp, "utf8")) as SiteAdapterSpec;
      out.push({ name: raw.name || fallbackName, source, filePath: fp, spec: raw });
    } catch (err) {
      out.push({
        name: fallbackName,
        source,
        filePath: fp,
        parseError: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return out;
}

export function listAdapters(opts: { dir?: string; includeBundled?: boolean } = {}) {
  const userDir = getAdaptersDir(opts.dir);
  const bundledDir = getBundledAdaptersDir();
  const userItems = readAdaptersFromDir(userDir, "user");
  const seen = new Set(userItems.map((a) => a.name));
  const bundledItems =
    opts.includeBundled === false
      ? []
      : readAdaptersFromDir(bundledDir, "bundled").filter((a) => !seen.has(a.name));
  return {
    adaptersDir: userDir,
    bundledDir,
    adapters: [...userItems, ...bundledItems].map((a) => ({
      name: a.name,
      source: a.source,
      filePath: a.filePath,
      mode: a.spec?.mode ?? null,
      domain: a.spec?.domain ?? null,
      readOnly: a.spec?.readOnly ?? false,
      description: a.spec?.description ?? "",
      parseError: a.parseError ?? null,
    })),
  };
}

export function resolveAdapterFile(nameOrPath: string, customDir?: string): { filePath: string; source: "user" | "bundled" | "path" } {
  const trimmed = (nameOrPath || "").trim();
  if (!trimmed) {
    throw new Error("Adapter name or file path is required.");
  }
  if (trimmed.endsWith(".json") || trimmed.includes("/") || trimmed.includes("\\")) {
    const abs = path.resolve(trimmed);
    if (!fs.existsSync(abs)) {
      throw new Error(`Adapter file not found: ${abs}`);
    }
    return { filePath: abs, source: "path" };
  }
  const cleanName = assertValidAdapterName(trimmed);
  const userFile = path.join(getAdaptersDir(customDir), `${cleanName}.json`);
  if (fs.existsSync(userFile)) {
    return { filePath: userFile, source: "user" };
  }
  const bundledFile = path.join(getBundledAdaptersDir(), `${cleanName}.json`);
  if (fs.existsSync(bundledFile)) {
    return { filePath: bundledFile, source: "bundled" };
  }
  throw new Error(`Adapter "${cleanName}" not found in ${getAdaptersDir(customDir)} or bundled adapters.`);
}

export function initAdapter(opts: {
  name: string;
  urlTemplate?: string;
  domain?: string;
  mode?: "fetch-json" | "cdp-extract";
  dir?: string;
  force?: boolean;
  policy?: SecurityPolicyConfig;
}): { created: boolean; filePath: string; spec: SiteAdapterSpec } {
  const cleanName = assertValidAdapterName(opts.name);
  const targetDir = getAdaptersDir(opts.dir);
  const targetFile = path.join(targetDir, `${cleanName}.json`);
  if (fs.existsSync(targetFile) && !opts.force) {
    throw new Error(`Adapter already exists: ${targetFile} (pass --force to overwrite).`);
  }

  const domain = (opts.domain || "arxiv.org").trim().toLowerCase();
  const mode = opts.mode ?? "cdp-extract";
  const urlTemplate = opts.urlTemplate?.trim() || `https://${domain}/abs/{{id}}`;
  const spec: SiteAdapterSpec = {
    name: cleanName,
    version: "1.0.0",
    description: `Read-only declarative site adapter for ${domain}`,
    domain,
    allowedHosts: [domain],
    readOnly: true,
    mode,
    urlTemplate,
    extract: mode === "fetch-json" ? { title: "message.title.0", doi: "message.DOI" } : { title: "h1", heading: "h2" },
    sampleArgs: { id: "sample" },
  };

  const validation = validateAdapterSpec(spec, opts.policy ?? getDefaultSecurityPolicy());
  if (!validation.valid) {
    throw new Error(`Adapter rejected by security/schema check: ${validation.errors.join("; ")}`);
  }

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(targetFile, JSON.stringify(spec, null, 2) + "\n", "utf8");
  return { created: true, filePath: targetFile, spec };
}

export function checkAdapter(
  nameOrPath: string,
  opts: { dir?: string; policy?: SecurityPolicyConfig } = {}
): AdapterValidationResult & { filePath: string; source: string } {
  const resolved = resolveAdapterFile(nameOrPath, opts.dir);
  const raw = JSON.parse(fs.readFileSync(resolved.filePath, "utf8")) as unknown;
  const res = validateAdapterSpec(raw, opts.policy ?? getDefaultSecurityPolicy());
  return {
    ...res,
    filePath: resolved.filePath,
    source: resolved.source,
  };
}

export async function runAdapter(opts: {
  nameOrPath: string;
  args?: Record<string, string>;
  dir?: string;
  policy?: SecurityPolicyConfig;
  dryRun?: boolean;
  manager?: LocalBrowserManager;
}): Promise<{
  ok: boolean;
  dryRun: boolean;
  adapter: string;
  mode: "fetch-json" | "cdp-extract";
  resolvedUrl: string;
  data?: Record<string, unknown>;
  error?: string;
}> {
  const policy = opts.policy ?? getDefaultSecurityPolicy();
  const checked = checkAdapter(opts.nameOrPath, { dir: opts.dir, policy });
  if (!checked.valid || !checked.spec) {
    throw new Error(`Adapter "${opts.nameOrPath}" failed validation: ${checked.errors.join("; ")}`);
  }

  const spec = checked.spec;
  const mergedArgs = { ...(spec.sampleArgs ?? {}), ...(opts.args ?? {}) };
  const resolvedUrl = renderUrlTemplate(spec.urlTemplate, mergedArgs);
  const urlGuard = evaluateUrlPolicy(resolvedUrl, policy);
  if (!urlGuard.allowed) {
    throw new Error(`Resolved adapter URL blocked by security policy: ${urlGuard.reason ?? resolvedUrl}`);
  }

  const parsedHost = new URL(resolvedUrl).hostname.toLowerCase();
  if (!spec.allowedHosts.some((ah) => parsedHost === ah || parsedHost.endsWith("." + ah))) {
    throw new Error(`Resolved host "${parsedHost}" escapes adapter allowedHosts [${spec.allowedHosts.join(", ")}].`);
  }

  if (opts.dryRun) {
    return {
      ok: true,
      dryRun: true,
      adapter: spec.name,
      mode: spec.mode,
      resolvedUrl,
    };
  }

  if (spec.mode === "fetch-json") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch(resolvedUrl, {
        headers: {
          Accept: "application/json",
          "User-Agent": "local-browser-mcp/0.12.1",
        },
        signal: controller.signal,
      });
      if (!resp.ok) {
        return {
          ok: false,
          dryRun: false,
          adapter: spec.name,
          mode: spec.mode,
          resolvedUrl,
          error: `HTTP ${resp.status} ${resp.statusText}`,
        };
      }
      const jsonBody = (await resp.json()) as unknown;
      const extracted: Record<string, unknown> = {};
      for (const [field, dotPath] of Object.entries(spec.extract)) {
        extracted[field] = sanitizeExtractedValue(resolveDotPath(jsonBody, dotPath), resolvedUrl);
      }
      return {
        ok: true,
        dryRun: false,
        adapter: spec.name,
        mode: spec.mode,
        resolvedUrl,
        data: extracted,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  if (!opts.manager) {
    throw new Error("LocalBrowserManager is required to run cdp-extract adapters (or pass --dry-run).");
  }

  const nav = await opts.manager.navigate(resolvedUrl, { newTab: true, waitUntil: "domcontentloaded", timeoutMs: 25000 });
  const selectorsJson = JSON.stringify(spec.extract);
  const recipeRes = await opts.manager.evalRecipeExpression<Record<string, unknown>>({
    tabId: nav.tabId,
    expectedHostSuffix: spec.allowedHosts[0],
    expression: `(() => {
      const map = ${selectorsJson};
      const out = {};
      for (const [field, sel] of Object.entries(map)) {
        const els = Array.from(document.querySelectorAll(sel));
        if (els.length === 0) out[field] = null;
        else if (els.length === 1) out[field] = (els[0].innerText || els[0].textContent || '').trim();
        else out[field] = els.slice(0, 20).map(e => (e.innerText || e.textContent || '').trim()).filter(Boolean);
      }
      return out;
    })()`,
  });

  return {
    ok: true,
    dryRun: false,
    adapter: spec.name,
    mode: spec.mode,
    resolvedUrl: recipeRes.url,
    data: sanitizeExtractedValue(recipeRes.value, recipeRes.url) as Record<string, unknown>,
  };
}

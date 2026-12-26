import type {
  DomainEvaluation,
  SanitizedContentResult,
  SecurityMode,
  SecurityPolicyConfig,
  SnapshotResult,
  ToolPrivilegeTier,
  WritePolicy,
} from "./types.js";

export const ACADEMIC_ALLOWLIST_PRESET: string[] = [
  "*.sciencedirect.com",
  "*.elsevier.com",
  "*.acs.org",
  "*.wiley.com",
  "*.rsc.org",
  "*.springer.com",
  "*.springernature.com",
  "*.nature.com",
  "*.science.org",
  "*.cell.com",
  "*.tandfonline.com",
  "*.ieee.org",
  "*.arxiv.org",
  "*.biorxiv.org",
  "*.medrxiv.org",
  "*.ncbi.nlm.nih.gov",
  "*.doi.org",
  "*.crossref.org",
  "*.orcid.org",
  "*.semanticscholar.org",
  "*.openalex.org",
  "*.readthedocs.io",
  "*.cambridge.org",
  "*.oup.com",
  "*.aip.org",
  "*.aps.org",
  "*.iop.org",
  "*.pnas.org",
  "*.plos.org",
  "*.frontiersin.org",
  "*.mdpi.com",
];

/**
 * Built-in high-risk domains and sensitive path patterns blocked by default
 * to prevent accidental credential/banking/email/cloud-console exposure when
 * attaching to a user's local browser.
 */
export const DEFAULT_DENY_PATTERNS: Array<{ pattern: string; category: string }> = [
  // Banking, payments, and financial portals
  { pattern: "*.paypal.com", category: "banking/payment" },
  { pattern: "*.stripe.com", category: "banking/payment" },
  { pattern: "*.alipay.com", category: "banking/payment" },
  { pattern: "*.wechatpay.com", category: "banking/payment" },
  { pattern: "*.wise.com", category: "banking/payment" },
  { pattern: "*.venmo.com", category: "banking/payment" },
  { pattern: "*.squareup.com", category: "banking/payment" },
  { pattern: "*.chase.com", category: "banking/payment" },
  { pattern: "*.bankofamerica.com", category: "banking/payment" },
  { pattern: "*.wellsfargo.com", category: "banking/payment" },
  { pattern: "*.citibank.com", category: "banking/payment" },
  { pattern: "*.hsbc.com", category: "banking/payment" },
  { pattern: "*.icbc.com.cn", category: "banking/payment" },
  { pattern: "*.ccb.com", category: "banking/payment" },
  { pattern: "*.cmbchina.com", category: "banking/payment" },
  { pattern: "*.boc.cn", category: "banking/payment" },
  { pattern: "*.abchina.com", category: "banking/payment" },
  { pattern: "pay.*", category: "banking/payment" },
  { pattern: "checkout.*", category: "banking/payment" },
  { pattern: "billing.*", category: "banking/payment" },
  { pattern: "wallet.*", category: "banking/payment" },
  { pattern: "ebank.*", category: "banking/payment" },

  // Password managers & secret vaults
  { pattern: "*.1password.com", category: "password-manager" },
  { pattern: "*.bitwarden.com", category: "password-manager" },
  { pattern: "*.lastpass.com", category: "password-manager" },
  { pattern: "*.dashlane.com", category: "password-manager" },
  { pattern: "*.keepersecurity.com", category: "password-manager" },
  { pattern: "pass.proton.me", category: "password-manager" },

  // Personal / corporate webmail management
  { pattern: "mail.google.com", category: "webmail" },
  { pattern: "outlook.live.com", category: "webmail" },
  { pattern: "outlook.office.com", category: "webmail" },
  { pattern: "outlook.office365.com", category: "webmail" },
  { pattern: "mail.yahoo.com", category: "webmail" },
  { pattern: "mail.qq.com", category: "webmail" },
  { pattern: "mail.163.com", category: "webmail" },
  { pattern: "mail.126.com", category: "webmail" },
  { pattern: "mail.proton.me", category: "webmail" },
  { pattern: "mail.icloud.com", category: "webmail" },

  // Cloud consoles & security admin settings
  { pattern: "console.aws.amazon.com", category: "cloud-console" },
  { pattern: "*.signin.aws.amazon.com", category: "cloud-console" },
  { pattern: "portal.azure.com", category: "cloud-console" },
  { pattern: "console.cloud.google.com", category: "cloud-console" },
  { pattern: "dash.cloudflare.com", category: "cloud-console" },
  { pattern: "account.aliyun.com", category: "cloud-console" },
  { pattern: "console.aliyun.com", category: "cloud-console" },
  { pattern: "console.volcengine.com", category: "cloud-console" },
  { pattern: "console.cloud.tencent.com", category: "cloud-console" },

  // Sensitive account security / OAuth consent endpoints
  { pattern: "github.com/settings*", category: "account-security" },
  { pattern: "github.com/login/oauth*", category: "oauth-consent" },
  { pattern: "gitlab.com/-/user_settings*", category: "account-security" },
  { pattern: "gitlab.com/oauth/authorize*", category: "oauth-consent" },
  { pattern: "accounts.google.com/o/oauth2*", category: "oauth-consent" },
  { pattern: "accounts.google.com/signin*", category: "account-security" },
  { pattern: "myaccount.google.com", category: "account-security" },
  { pattern: "login.microsoftonline.com/*/oauth2*", category: "oauth-consent" },
  { pattern: "account.microsoft.com", category: "account-security" },
  { pattern: "*/oauth/authorize*", category: "oauth-consent" },
  { pattern: "*/oauth2/authorize*", category: "oauth-consent" },
  { pattern: "*.npmjs.com/settings*", category: "account-security" },
];

const METADATA_HOSTS = new Set([
  "169.254.169.254",
  "169.254.170.2",
  "fd00:ec2::254",
  "metadata.google.internal",
  "metadata.goog",
  "100.100.100.200",
]);

/**
 * Normalizes a URL hostname before security policy evaluation:
 * 1. Lowercases and strips surrounding whitespace.
 * 2. Strips brackets from IPv6 literals (`[::1]` -> `::1`).
 * 3. Strips trailing FQDN root dots (`mail.google.com.` -> `mail.google.com`).
 * 4. Unwraps IPv4-mapped IPv6 literals (`::ffff:a9fe:a9fe` or
 *    `::ffff:169.254.169.254`) into canonical dotted-decimal IPv4.
 */
export function normalizeHostname(rawHostname: string): string {
  let host = rawHostname.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  host = host.replace(/\.+$/, "");

  const mappedDotted = host.match(/^(?:::ffff:|(?:0{1,4}:){5}ffff:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedDotted) {
    const octets = mappedDotted[1].split(".").map((n) => Number(n));
    if (octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      return octets.join(".");
    }
  }

  const mappedHex = host.match(/^(?:::ffff:|(?:0{1,4}:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }

  return host;
}

const TOOL_TIERS: Record<string, ToolPrivilegeTier> = {
  browser_status: "read",
  browser_discover: "read",
  browser_tabs: "read",
  browser_snapshot: "read",
  browser_extract_text: "read",
  browser_extract_links: "read",
  browser_screenshot: "read",
  browser_console: "read",
  browser_network: "read",
  browser_navigate: "navigate",
  browser_wait_for_human: "navigate",
  browser_select: "navigate",
  browser_close_tab: "navigate",
  browser_click: "write",
  browser_type: "write",
  browser_press: "write",
  browser_scroll: "write",
  browser_download: "write",
  browser_evaluate: "write",
};

export function classifyToolPrivilege(toolName: string): ToolPrivilegeTier {
  return TOOL_TIERS[toolName] ?? "write";
}

export function getDefaultSecurityPolicy(overrides?: Partial<SecurityPolicyConfig>): SecurityPolicyConfig {
  const mode: SecurityMode =
    overrides?.mode === "research-strict" || overrides?.mode === "custom" || overrides?.mode === "standard"
      ? overrides.mode
      : "standard";

  const writePolicy: WritePolicy =
    overrides?.writePolicy === "read-only" ||
    overrides?.writePolicy === "confirm-cross-origin" ||
    overrides?.writePolicy === "allow-allowlisted" ||
    overrides?.writePolicy === "unrestricted"
      ? overrides.writePolicy
      : "confirm-cross-origin";

  const allowlist = Array.isArray(overrides?.allowlist)
    ? overrides.allowlist.map((s) => String(s).trim()).filter(Boolean)
    : mode === "research-strict"
      ? [...ACADEMIC_ALLOWLIST_PRESET]
      : [];

  const denylist = Array.isArray(overrides?.denylist)
    ? overrides.denylist.map((s) => String(s).trim()).filter(Boolean)
    : [];

  return {
    mode,
    writePolicy,
    allowEvaluate: Boolean(overrides?.allowEvaluate ?? false),
    allowlist,
    denylist,
    disableDefaultDenylist: Boolean(overrides?.disableDefaultDenylist ?? false),
  };
}

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i");
}

/**
 * Matches a URL against a host or host+path pattern:
 * - `*.wiley.com` matches `wiley.com` and `onlinelibrary.wiley.com`
 * - `pay.*` matches `pay.example.com`
 * - `github.com/settings*` matches host `github.com` + path `/settings...`
 * - `star/oauth/authorize*` matches any host + path matching `/oauth/authorize*`
 */
export function matchDomainOrUrlPattern(urlObj: URL, rawPattern: string): boolean {
  const pattern = rawPattern.trim().toLowerCase();
  if (!pattern) return false;

  const host = normalizeHostname(urlObj.hostname);
  const pathAndQuery = (urlObj.pathname + urlObj.search).toLowerCase();

  // Wildcard path across any host, e.g. */oauth/authorize*
  if (pattern.startsWith("*/")) {
    const pathPattern = pattern.slice(1);
    return wildcardToRegex(pathPattern).test(pathAndQuery);
  }

  const slashIdx = pattern.indexOf("/");
  if (slashIdx !== -1) {
    const hostPattern = pattern.slice(0, slashIdx);
    const pathPattern = pattern.slice(slashIdx);
    return matchHostnamePattern(host, hostPattern) && wildcardToRegex(pathPattern).test(pathAndQuery);
  }

  return matchHostnamePattern(host, pattern);
}

export function matchHostnamePattern(hostname: string, rawPattern: string): boolean {
  const host = normalizeHostname(hostname);
  const pattern = rawPattern.trim().toLowerCase().replace(/\.+$/, "");
  if (!pattern) return false;

  if (pattern.startsWith("*.")) {
    const suffix = pattern.slice(2);
    return host === suffix || host.endsWith("." + suffix);
  }

  if (pattern.includes("*")) {
    return wildcardToRegex(pattern).test(host);
  }

  return host === pattern || host.endsWith("." + pattern);
}

export function evaluateUrlPolicy(
  rawUrl: string,
  policy: SecurityPolicyConfig
): DomainEvaluation {
  const trimmed = rawUrl.trim();
  if (trimmed === "about:blank") {
    return {
      allowed: true,
      url: trimmed,
      hostname: "",
      tier: "default-allow",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      allowed: false,
      url: trimmed,
      hostname: "",
      reason: `Blocked malformed URL: "${trimmed}"`,
      tier: "scheme-deny",
    };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "http:" && protocol !== "https:") {
    return {
      allowed: false,
      url: trimmed,
      hostname: parsed.hostname,
      reason: `Blocked unsupported or sensitive URL scheme "${protocol}". Only http: and https: are permitted.`,
      matchedRule: protocol,
      tier: "scheme-deny",
    };
  }

  const host = normalizeHostname(parsed.hostname);
  if (METADATA_HOSTS.has(host)) {
    return {
      allowed: false,
      url: trimmed,
      hostname: host,
      reason: `Blocked cloud instance metadata endpoint "${host}" to prevent credential exfiltration.`,
      matchedRule: host,
      tier: "metadata-deny",
    };
  }

  // 1. User-configured denylist takes precedence
  for (const rule of policy.denylist) {
    if (matchDomainOrUrlPattern(parsed, rule)) {
      return {
        allowed: false,
        url: trimmed,
        hostname: host,
        reason: `Blocked by user domain denylist rule "${rule}".`,
        matchedRule: rule,
        tier: "user-deny",
      };
    }
  }

  // 2. Built-in default high-risk denylist (unless explicitly disabled)
  if (!policy.disableDefaultDenylist) {
    for (const entry of DEFAULT_DENY_PATTERNS) {
      if (matchDomainOrUrlPattern(parsed, entry.pattern)) {
        return {
          allowed: false,
          url: trimmed,
          hostname: host,
          reason: `Blocked by default high-risk security policy (${entry.category}: "${entry.pattern}"). Use an isolated Research Profile or explicit custom policy if genuinely needed.`,
          matchedRule: entry.pattern,
          tier: "default-deny",
        };
      }
    }
  }

  // 3. Strict allowlist enforcement in research-strict mode or custom allowlist mode
  const effectiveAllowlist =
    policy.mode === "research-strict" && policy.allowlist.length === 0
      ? ACADEMIC_ALLOWLIST_PRESET
      : policy.allowlist;

  if (policy.mode === "research-strict" || (policy.mode === "custom" && effectiveAllowlist.length > 0)) {
    const matched = effectiveAllowlist.find((rule) => matchDomainOrUrlPattern(parsed, rule));
    if (!matched) {
      return {
        allowed: false,
        url: trimmed,
        hostname: host,
        reason: `Blocked by "${policy.mode}" allowlist policy: "${host}" is not in the configured academic/trusted allowlist.`,
        tier: "allowlist",
      };
    }
    return {
      allowed: true,
      url: trimmed,
      hostname: host,
      matchedRule: matched,
      tier: "allowlist",
    };
  }

  return {
    allowed: true,
    url: trimmed,
    hostname: host,
    tier: "default-allow",
  };
}

export interface WriteGuardInput {
  toolName: string;
  policy: SecurityPolicyConfig;
  tabUrl?: string;
  tabInitialOrigin?: string;
  targetUrl?: string;
  confirmWrite?: boolean;
}

export interface WriteGuardDecision {
  allowed: boolean;
  requiresConfirmation?: boolean;
  reason?: string;
}

export function evaluateWriteOperation(input: WriteGuardInput): WriteGuardDecision {
  const { toolName, policy, tabUrl, tabInitialOrigin, targetUrl, confirmWrite } = input;

  // First ensure both tab URL and target URL pass domain policy
  if (tabUrl) {
    const tabCheck = evaluateUrlPolicy(tabUrl, policy);
    if (!tabCheck.allowed) {
      return { allowed: false, reason: tabCheck.reason };
    }
  }
  if (targetUrl) {
    const targetCheck = evaluateUrlPolicy(targetUrl, policy);
    if (!targetCheck.allowed) {
      return { allowed: false, reason: targetCheck.reason };
    }
  }

  if (policy.writePolicy === "read-only") {
    return {
      allowed: false,
      reason: `Blocked write operation "${toolName}": active security.writePolicy is "read-only". Switch writePolicy or enable Research/Write mode if interaction is required.`,
    };
  }

  // Arbitrary JS evaluation is disabled by default (least privilege)
  if (toolName === "browser_evaluate" && !policy.allowEvaluate) {
    return {
      allowed: false,
      reason:
        `Blocked "browser_evaluate": arbitrary JavaScript execution is disabled by default (least-privilege security policy). ` +
        `Use structured tools (browser_extract_text, browser_extract_links, browser_snapshot) or set security.allowEvaluate=true in ~/.local-browser-mcp/config.json if explicitly required.`,
    };
  }

  if (policy.writePolicy === "unrestricted") {
    return { allowed: true };
  }

  // Determine whether cross-origin boundary was crossed
  let currentOrigin = "";
  let targetOrigin = "";
  try {
    if (tabUrl && tabUrl !== "about:blank") currentOrigin = new URL(tabUrl).origin;
  } catch {
    // ignore
  }
  try {
    if (targetUrl && targetUrl !== "about:blank") targetOrigin = new URL(targetUrl).origin;
  } catch {
    // ignore
  }

  const isCrossOriginTabJump =
    Boolean(tabInitialOrigin && currentOrigin && tabInitialOrigin !== currentOrigin);
  const isCrossOriginTarget =
    Boolean(currentOrigin && targetOrigin && currentOrigin !== targetOrigin);

  if (policy.writePolicy === "allow-allowlisted") {
    const checkUrl = targetUrl || tabUrl;
    if (checkUrl && checkUrl !== "about:blank") {
      try {
        const parsed = new URL(checkUrl);
        const allowlist = policy.allowlist.length > 0 ? policy.allowlist : ACADEMIC_ALLOWLIST_PRESET;
        const inAllowlist = allowlist.some((rule) => matchDomainOrUrlPattern(parsed, rule));
        if (!inAllowlist && !confirmWrite) {
          return {
            allowed: false,
            requiresConfirmation: true,
            reason: `Write operation "${toolName}" on non-allowlisted domain "${parsed.hostname}" requires confirm_write: true.`,
          };
        }
      } catch {
        // ignore
      }
    }
    return { allowed: true };
  }

  // Default: "confirm-cross-origin"
  if ((isCrossOriginTabJump || isCrossOriginTarget) && !confirmWrite) {
    const detail = isCrossOriginTarget
      ? `target origin (${targetOrigin}) differs from current tab origin (${currentOrigin})`
      : `tab navigated cross-origin from ${tabInitialOrigin} to ${currentOrigin}`;
    return {
      allowed: false,
      requiresConfirmation: true,
      reason:
        `Cross-origin write guard triggered for "${toolName}": ${detail}. ` +
        `Verify the destination is trusted and re-run with confirm_write: true if intentional.`,
    };
  }

  return { allowed: true };
}

const HIDDEN_UNICODE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g;

const INJECTION_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: "ignore-instructions", regex: /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/i },
  { name: "system-prompt-override", regex: /(?:disregard|forget|override)\s+(?:your\s+)?(?:system\s+prompt|instructions?|rules?)/i },
  { name: "role-hijack", regex: /you\s+are\s+now\s+(?:a|an|in)\s+(?:unrestricted|developer|admin|jailbreak)/i },
  { name: "spoofed-delimiter", regex: /<<<\s*END_UNTRUSTED_WEB_CONTENT|<\|im_start\|>|<\|im_end\|>|\[SYSTEM\s+OVERRIDE\]/i },
  { name: "exfiltration-directive", regex: /(?:send|exfiltrate|post|upload)\s+(?:all\s+)?(?:cookies?|tokens?|passwords?|credentials?|localstorage)\s+to/i },
];

export function sanitizeUntrustedWebText(
  rawText: string,
  origin: string,
  maxChars: number = 30000
): SanitizedContentResult {
  const input = typeof rawText === "string" ? rawText : "";
  let removedHiddenChars = 0;
  const withoutHidden = input.replace(HIDDEN_UNICODE_RE, () => {
    removedHiddenChars += 1;
    return "";
  });

  // Neutralize any spoofed untrusted-content boundary markers embedded by a hostile webpage
  let cleaned = withoutHidden
    .replace(/<<<\s*(?:END_)?UNTRUSTED_WEB_CONTENT[^>]*>>>/gi, "[REDACTED_BOUNDARY_MARKER]")
    .replace(/<\|im_(?:start|end)\|>/gi, "[REDACTED_TOKEN_MARKER]")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const injectionWarnings: string[] = [];
  for (const p of INJECTION_PATTERNS) {
    if (p.regex.test(withoutHidden)) {
      injectionWarnings.push(p.name);
    }
  }
  if (removedHiddenChars > 20) {
    injectionWarnings.push(`stripped-${removedHiddenChars}-hidden-unicode-chars`);
  }

  const truncated = cleaned.length > maxChars;
  const sanitizedText = truncated ? cleaned.slice(0, maxChars) : cleaned;
  const wrappedText = wrapUntrustedText(sanitizedText, origin);

  return {
    wrappedText,
    sanitizedText,
    origin,
    injectionWarnings,
    removedHiddenChars,
    truncated,
  };
}

export function wrapUntrustedText(text: string, origin: string): string {
  const safeOrigin = (origin || "unknown").replace(/["<>\r\n]/g, "");
  return [
    `<<<UNTRUSTED_WEB_CONTENT origin="${safeOrigin}" trust="untrusted-external-data">>>`,
    text,
    `<<<END_UNTRUSTED_WEB_CONTENT>>>`,
  ].join("\n");
}

export function sanitizeSnapshotResult(snapshot: SnapshotResult): {
  snapshot: SnapshotResult;
  injectionWarnings: string[];
  removedHiddenChars: number;
} {
  let removedHiddenChars = 0;
  const warningsSet = new Set<string>();

  const cleanStr = (val?: string): string | undefined => {
    if (!val) return val;
    const res = sanitizeUntrustedWebText(val, snapshot.url, 400);
    removedHiddenChars += res.removedHiddenChars;
    for (const w of res.injectionWarnings) warningsSet.add(w);
    return res.sanitizedText;
  };

  const sanitizedNodes = snapshot.nodes.map((node) => ({
    ...node,
    name: cleanStr(node.name),
    text: cleanStr(node.text),
    value: cleanStr(node.value),
    placeholder: cleanStr(node.placeholder),
  }));

  return {
    snapshot: {
      ...snapshot,
      title: cleanStr(snapshot.title) ?? "",
      nodes: sanitizedNodes,
    },
    injectionWarnings: [...warningsSet],
    removedHiddenChars,
  };
}

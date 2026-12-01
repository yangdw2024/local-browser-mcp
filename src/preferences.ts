import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDefaultSecurityPolicy } from "./security.js";
import type {
  BrowserPreferenceChannel,
  BrowserProfileMode,
  SecurityPolicyConfig,
  UserPreferences,
} from "./types.js";

const VALID_CHANNELS = new Set<BrowserPreferenceChannel>([
  "auto",
  "chrome",
  "edge",
  "brave",
  "chromium",
]);

const VALID_PROFILE_MODES = new Set<BrowserProfileMode>(["research", "managed", "attach"]);

export function getDefaultPreferencesPath(): string {
  return path.join(os.homedir(), ".local-browser-mcp", "config.json");
}

export function normalizeChannel(value: unknown): BrowserPreferenceChannel {
  if (typeof value === "string" && VALID_CHANNELS.has(value as BrowserPreferenceChannel)) {
    return value as BrowserPreferenceChannel;
  }
  return "auto";
}

export function normalizeProfileMode(value: unknown): BrowserProfileMode {
  if (typeof value === "string" && VALID_PROFILE_MODES.has(value as BrowserProfileMode)) {
    return value as BrowserProfileMode;
  }
  return "research";
}

export function loadPreferences(filePath: string = getDefaultPreferencesPath()): UserPreferences {
  try {
    if (!fs.existsSync(filePath)) {
      return {
        preferredChannel: "auto",
        profileMode: "research",
        security: getDefaultSecurityPolicy(),
      };
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        preferredChannel: "auto",
        profileMode: "research",
        security: getDefaultSecurityPolicy(),
      };
    }
    const prefs: UserPreferences = {
      preferredChannel: normalizeChannel(parsed.preferredChannel),
      profileMode: normalizeProfileMode(parsed.profileMode),
      security: getDefaultSecurityPolicy(
        parsed.security && typeof parsed.security === "object" && !Array.isArray(parsed.security)
          ? (parsed.security as Partial<SecurityPolicyConfig>)
          : undefined
      ),
    };
    if (typeof parsed.preferredProfile === "string" && parsed.preferredProfile.trim()) {
      prefs.preferredProfile = parsed.preferredProfile.trim();
    }
    if (typeof parsed.cdpUrl === "string" && parsed.cdpUrl.trim()) {
      prefs.cdpUrl = parsed.cdpUrl.trim();
    }
    if (typeof parsed.downloadDir === "string" && parsed.downloadDir.trim()) {
      prefs.downloadDir = parsed.downloadDir.trim();
    }
    if (typeof parsed.autoLaunch === "boolean") {
      prefs.autoLaunch = parsed.autoLaunch;
    }
    if (typeof parsed.updatedAt === "string") {
      prefs.updatedAt = parsed.updatedAt;
    }
    return prefs;
  } catch {
    return {
      preferredChannel: "auto",
      profileMode: "research",
      security: getDefaultSecurityPolicy(),
    };
  }
}

export function savePreferences(
  patch: Partial<UserPreferences>,
  filePath: string = getDefaultPreferencesPath()
): UserPreferences {
  const current = loadPreferences(filePath);
  const mergedSecurity = patch.security
    ? getDefaultSecurityPolicy({ ...(current.security ?? {}), ...patch.security })
    : current.security ?? getDefaultSecurityPolicy();

  const next: UserPreferences = {
    ...current,
    ...patch,
    preferredChannel:
      patch.preferredChannel !== undefined
        ? normalizeChannel(patch.preferredChannel)
        : current.preferredChannel,
    profileMode:
      patch.profileMode !== undefined
        ? normalizeProfileMode(patch.profileMode)
        : current.profileMode ?? "research",
    security: mergedSecurity,
    updatedAt: new Date().toISOString(),
  };

  // Allow explicitly clearing optional string fields via empty string or undefined when passed in patch
  if ("preferredProfile" in patch && (!patch.preferredProfile || !patch.preferredProfile.trim())) {
    delete next.preferredProfile;
  }
  if ("downloadDir" in patch && (!patch.downloadDir || !patch.downloadDir.trim())) {
    delete next.downloadDir;
  }
  if ("cdpUrl" in patch && (!patch.cdpUrl || !patch.cdpUrl.trim())) {
    delete next.cdpUrl;
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, filePath);
  return next;
}

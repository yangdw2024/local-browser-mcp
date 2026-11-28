import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { loadPreferences } from "./preferences.js";
import type {
  BrowserChannel,
  BrowserDiscoveryResult,
  BrowserPreferenceChannel,
  CdpVersionInfo,
  UserPreferences,
} from "./types.js";

function fileExists(p: string): boolean {
  try {
    return fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

export function discoverBrowsers(): BrowserDiscoveryResult[] {
  const platform = process.platform;
  const home = os.homedir();
  const candidates: Array<{
    name: string;
    channel: BrowserDiscoveryResult["channel"];
    paths: string[];
    defaultUserDataDir: string;
  }> = [];

  if (platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const programFiles = process.env.PROGRAMFILES || "C:\\Program Files";
    const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";

    candidates.push(
      {
        name: "Google Chrome",
        channel: "chrome",
        paths: [
          path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
          path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
          path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
        ],
        defaultUserDataDir: path.join(localAppData, "Google", "Chrome", "User Data"),
      },
      {
        name: "Microsoft Edge",
        channel: "edge",
        paths: [
          path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe"),
        ],
        defaultUserDataDir: path.join(localAppData, "Microsoft", "Edge", "User Data"),
      },
      {
        name: "Brave",
        channel: "brave",
        paths: [
          path.join(programFiles, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
          path.join(programFilesX86, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
          path.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        ],
        defaultUserDataDir: path.join(localAppData, "BraveSoftware", "Brave-Browser", "User Data"),
      }
    );
  } else if (platform === "darwin") {
    const appSupport = path.join(home, "Library", "Application Support");
    candidates.push(
      {
        name: "Google Chrome",
        channel: "chrome",
        paths: [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          path.join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
        ],
        defaultUserDataDir: path.join(appSupport, "Google", "Chrome"),
      },
      {
        name: "Microsoft Edge",
        channel: "edge",
        paths: [
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          path.join(home, "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
        ],
        defaultUserDataDir: path.join(appSupport, "Microsoft Edge"),
      },
      {
        name: "Brave",
        channel: "brave",
        paths: [
          "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
          path.join(home, "Applications/Brave Browser.app/Contents/MacOS/Brave Browser"),
        ],
        defaultUserDataDir: path.join(appSupport, "BraveSoftware", "Brave-Browser"),
      }
    );
  } else {
    const configDir = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
    candidates.push(
      {
        name: "Google Chrome",
        channel: "chrome",
        paths: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/snap/bin/chromium"],
        defaultUserDataDir: path.join(configDir, "google-chrome"),
      },
      {
        name: "Microsoft Edge",
        channel: "edge",
        paths: ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"],
        defaultUserDataDir: path.join(configDir, "microsoft-edge"),
      },
      {
        name: "Brave",
        channel: "brave",
        paths: ["/usr/bin/brave-browser", "/usr/bin/brave"],
        defaultUserDataDir: path.join(configDir, "BraveSoftware", "Brave-Browser"),
      },
      {
        name: "Chromium",
        channel: "chromium",
        paths: ["/usr/bin/chromium", "/usr/bin/chromium-browser"],
        defaultUserDataDir: path.join(configDir, "chromium"),
      }
    );
  }

  const found: BrowserDiscoveryResult[] = [];
  for (const c of candidates) {
    for (const exe of c.paths) {
      if (fileExists(exe)) {
        found.push({
          name: c.name,
          channel: c.channel,
          executablePath: exe,
          defaultUserDataDir: c.defaultUserDataDir,
        });
        break;
      }
    }
  }
  return found;
}

export function getManagedProfileDir(channel: string = "chrome"): string {
  return path.join(os.homedir(), ".local-browser-mcp", "profiles", channel);
}

export interface DevToolsActivePortInfo {
  port: number;
  wsPath: string;
  wsUrl: string;
  userDataDir: string;
  browserName: string;
  channel: BrowserDiscoveryResult["channel"];
}

export interface BrowserProfileSummary {
  channel: BrowserDiscoveryResult["channel"];
  browserName: string;
  profileDirectory: string;
  name: string;
  email?: string;
}

export function readDevToolsActivePort(userDataDir: string): { port: number; wsPath: string; wsUrl: string } | null {
  const filePath = path.join(userDataDir, "DevToolsActivePort");
  if (!fileExists(filePath)) return null;
  try {
    const lines = fs
      .readFileSync(filePath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return null;
    const port = Number(lines[0]);
    const wsPath = lines[1];
    if (!Number.isInteger(port) || port <= 0 || !wsPath.startsWith("/")) return null;
    return {
      port,
      wsPath,
      wsUrl: `ws://127.0.0.1:${port}${wsPath}`,
    };
  } catch {
    return null;
  }
}

export function discoverDevToolsActivePort(
  preferredChannel?: BrowserDiscoveryResult["channel"]
): DevToolsActivePortInfo | null {
  const browsers = discoverBrowsers();
  const ordered = preferredChannel
    ? [...browsers.filter((b) => b.channel === preferredChannel), ...browsers.filter((b) => b.channel !== preferredChannel)]
    : browsers;

  // Check default browser User Data directories first (Chrome 136+ chrome://inspect/#remote-debugging)
  for (const b of ordered) {
    const info = readDevToolsActivePort(b.defaultUserDataDir);
    if (info) {
      return {
        ...info,
        userDataDir: b.defaultUserDataDir,
        browserName: b.name,
        channel: b.channel,
      };
    }
  }

  // Also check managed profile directories
  for (const b of ordered) {
    const managedDir = getManagedProfileDir(b.channel);
    const info = readDevToolsActivePort(managedDir);
    if (info) {
      return {
        ...info,
        userDataDir: managedDir,
        browserName: b.name,
        channel: b.channel,
      };
    }
  }

  return null;
}

export function discoverBrowserProfiles(
  preferredChannel?: BrowserDiscoveryResult["channel"]
): BrowserProfileSummary[] {
  const browsers = discoverBrowsers();
  const list = preferredChannel ? browsers.filter((b) => b.channel === preferredChannel) : browsers;
  const profiles: BrowserProfileSummary[] = [];

  for (const b of list) {
    const localStatePath = path.join(b.defaultUserDataDir, "Local State");
    if (!fileExists(localStatePath)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(localStatePath, "utf8")) as {
        profile?: { info_cache?: Record<string, { name?: string; user_name?: string; gaia_name?: string }> };
      };
      const cache = data.profile?.info_cache ?? {};
      for (const [dir, info] of Object.entries(cache)) {
        profiles.push({
          channel: b.channel,
          browserName: b.name,
          profileDirectory: dir,
          name: info.name || info.gaia_name || dir,
          email: info.user_name || undefined,
        });
      }
    } catch {
      // ignore unreadable Local State
    }
  }

  return profiles;
}

export async function probeCdpEndpoint(
  cdpUrl: string,
  timeoutMs: number = 2500
): Promise<CdpVersionInfo | null> {
  const base = cdpUrl.replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/json/version`, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as CdpVersionInfo;
    if (!data || typeof data.webSocketDebuggerUrl !== "string") return null;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function inspectUrlForChannel(channel: BrowserChannel): string {
  if (channel === "edge") return "edge://inspect/#remote-debugging";
  if (channel === "brave") return "brave://inspect/#remote-debugging";
  return "chrome://inspect/#remote-debugging";
}

export function browserMatchesChannel(browserHeader: string | undefined, channel: BrowserChannel): boolean {
  if (!browserHeader) return false;
  const lower = browserHeader.toLowerCase();
  if (channel === "edge") return lower.includes("edg/") || lower.includes("edge");
  if (channel === "brave") return lower.includes("brave");
  if (channel === "chrome") return lower.includes("chrome/") && !lower.includes("edg/");
  return true;
}

export function isTcpPortOpen(port: number, host: string = "127.0.0.1", timeoutMs: number = 350): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

async function findAvailablePort(startPort: number): Promise<number> {
  for (let p = startPort; p < startPort + 20; p++) {
    const busy = await isTcpPortOpen(p, "127.0.0.1", 150);
    if (!busy) return p;
  }
  return startPort;
}

export interface BrowserEcosystemEntry {
  channel: BrowserChannel;
  name: string;
  executablePath: string;
  defaultUserDataDir: string;
  managedProfileDir: string;
  inspectUrl: string;
  defaultActivePort: { port: number; wsUrl: string; live: boolean } | null;
  managedActivePort: { port: number; wsUrl: string; live: boolean } | null;
  profiles: BrowserProfileSummary[];
}

export interface BrowserEcosystemReport {
  preferences: UserPreferences;
  httpCdp: { url: string; reachable: boolean; browser?: string } | null;
  browsers: BrowserEcosystemEntry[];
}

export async function discoverBrowserEcosystem(
  cdpUrl: string = "http://127.0.0.1:9222",
  preferencesPath?: string
): Promise<BrowserEcosystemReport> {
  const preferences = loadPreferences(preferencesPath);
  const browsers = discoverBrowsers();
  const allProfiles = discoverBrowserProfiles();
  const httpInfo = await probeCdpEndpoint(cdpUrl, 1200);

  const entries: BrowserEcosystemEntry[] = [];
  for (const b of browsers) {
    const defPort = readDevToolsActivePort(b.defaultUserDataDir);
    const mgdDir = getManagedProfileDir(b.channel);
    const mgdPort = readDevToolsActivePort(mgdDir);

    const defLive = defPort ? await isTcpPortOpen(defPort.port) : false;
    const mgdLive = mgdPort ? await isTcpPortOpen(mgdPort.port) : false;

    entries.push({
      channel: b.channel,
      name: b.name,
      executablePath: b.executablePath,
      defaultUserDataDir: b.defaultUserDataDir,
      managedProfileDir: mgdDir,
      inspectUrl: inspectUrlForChannel(b.channel),
      defaultActivePort: defPort ? { port: defPort.port, wsUrl: defPort.wsUrl, live: defLive } : null,
      managedActivePort: mgdPort ? { port: mgdPort.port, wsUrl: mgdPort.wsUrl, live: mgdLive } : null,
      profiles: allProfiles.filter((p) => p.channel === b.channel),
    });
  }

  return {
    preferences,
    httpCdp: {
      url: cdpUrl,
      reachable: Boolean(httpInfo),
      browser: httpInfo?.Browser,
    },
    browsers: entries,
  };
}

export interface ResolvedBrowserEndpoint {
  wsUrl: string;
  source: "ws-url" | "devtools-active-port" | "http-cdp";
  browserHint?: string;
  channel?: BrowserChannel;
  userDataDir?: string;
}

export async function resolveBrowserEndpoint(
  cdpUrl: string,
  preferredChannel?: BrowserPreferenceChannel,
  timeoutMs: number = 2000
): Promise<ResolvedBrowserEndpoint | null> {
  if (/^wss?:\/\//i.test(cdpUrl)) {
    return { wsUrl: cdpUrl, source: "ws-url" };
  }

  const browsers = discoverBrowsers();
  const specificChannel =
    preferredChannel && preferredChannel !== "auto" ? preferredChannel : undefined;

  const ordered = specificChannel
    ? browsers.filter((b) => b.channel === specificChannel)
    : browsers;

  // 1. Check live DevToolsActivePort in the preferred browser(s) default User Data
  for (const b of ordered) {
    const info = readDevToolsActivePort(b.defaultUserDataDir);
    if (info && (await isTcpPortOpen(info.port))) {
      return {
        wsUrl: info.wsUrl,
        source: "devtools-active-port",
        browserHint: b.name,
        channel: b.channel,
        userDataDir: b.defaultUserDataDir,
      };
    }
  }

  // 2. Check live DevToolsActivePort in managed profile(s)
  for (const b of ordered) {
    const mgd = getManagedProfileDir(b.channel);
    const info = readDevToolsActivePort(mgd);
    if (info && (await isTcpPortOpen(info.port))) {
      return {
        wsUrl: info.wsUrl,
        source: "devtools-active-port",
        browserHint: b.name,
        channel: b.channel,
        userDataDir: mgd,
      };
    }
  }

  // 3. Check traditional HTTP /json/version endpoint (respecting explicit channel preference when set)
  const httpInfo = await probeCdpEndpoint(cdpUrl, timeoutMs);
  if (httpInfo?.webSocketDebuggerUrl) {
    if (!specificChannel || browserMatchesChannel(httpInfo.Browser, specificChannel)) {
      return {
        wsUrl: httpInfo.webSocketDebuggerUrl,
        source: "http-cdp",
        browserHint: httpInfo.Browser,
      };
    }
  }

  return null;
}

export interface LaunchBrowserOptions {
  port?: number;
  channel?: BrowserChannel;
  browserPath?: string;
  userDataDir?: string;
  profileDirectory?: string;
  useDefaultProfile?: boolean;
  startUrl?: string;
  waitTimeoutMs?: number;
}

export interface LaunchBrowserResult {
  cdpUrl: string;
  executablePath: string;
  userDataDir: string;
  pid: number | undefined;
  version: CdpVersionInfo;
}

export async function launchLocalBrowser(
  opts: LaunchBrowserOptions = {}
): Promise<LaunchBrowserResult> {
  const requestedPort = opts.port ?? 9222;
  const requestedCdpUrl = `http://127.0.0.1:${requestedPort}`;

  // Reuse existing browser ONLY if no conflicting channel was explicitly requested
  const existing = await probeCdpEndpoint(requestedCdpUrl, 1200);
  if (existing && (!opts.channel || browserMatchesChannel(existing.Browser, opts.channel))) {
    return {
      cdpUrl: requestedCdpUrl,
      executablePath: opts.browserPath ?? "(already running)",
      userDataDir: opts.userDataDir ?? "(existing browser session)",
      pid: undefined,
      version: existing,
    };
  }

  // Also check if the requested channel already has a live DevToolsActivePort
  if (opts.channel) {
    const liveExisting = await resolveBrowserEndpoint(requestedCdpUrl, opts.channel, 800);
    if (liveExisting && liveExisting.source === "devtools-active-port") {
      return {
        cdpUrl: `ws://127.0.0.1:${new URL(liveExisting.wsUrl).port}`,
        executablePath: opts.browserPath ?? "(already running)",
        userDataDir: liveExisting.userDataDir ?? "(existing browser session)",
        pid: undefined,
        version: {
          Browser: liveExisting.browserHint ?? opts.channel,
          "Protocol-Version": "1.3",
          "User-Agent": "",
          webSocketDebuggerUrl: liveExisting.wsUrl,
        },
      };
    }
  }

  const port = await findAvailablePort(requestedPort);
  const cdpUrl = `http://127.0.0.1:${port}`;

  const discovered = discoverBrowsers();
  let chosen: BrowserDiscoveryResult | undefined;
  if (opts.browserPath) {
    if (!fileExists(opts.browserPath)) {
      throw new Error(`Configured browser executable does not exist: ${opts.browserPath}`);
    }
    chosen = {
      name: path.basename(opts.browserPath),
      channel: opts.channel ?? "chrome",
      executablePath: opts.browserPath,
      defaultUserDataDir: getManagedProfileDir(opts.channel ?? "chrome"),
    };
  } else if (opts.channel) {
    chosen = discovered.find((b) => b.channel === opts.channel);
    if (!chosen) {
      throw new Error(
        `Browser channel "${opts.channel}" not found on this machine. Detected: ${
          discovered.map((d) => d.channel).join(", ") || "none"
        }`
      );
    }
  } else {
    chosen = discovered[0];
    if (!chosen) {
      throw new Error(
        "No Chromium-based browser (Chrome/Edge/Brave/Chromium) found. Specify --browser-path explicitly."
      );
    }
  }

  // Note: Chrome 136+ refuses --remote-debugging-port on the default User Data dir
  // unless a non-default --user-data-dir is supplied. We default to a dedicated persistent
  // profile under ~/.local-browser-mcp/profiles/<channel> so cookies/logins persist across
  // runs AND never collide with Chrome's security restriction or lock existing windows.
  const userDataDir = opts.userDataDir
    ? path.resolve(opts.userDataDir)
    : opts.useDefaultProfile
      ? chosen.defaultUserDataDir
      : getManagedProfileDir(chosen.channel);

  fs.mkdirSync(userDataDir, { recursive: true });

  const args: string[] = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
  ];
  if (opts.profileDirectory) {
    args.push(`--profile-directory=${opts.profileDirectory}`);
  }
  if (opts.startUrl) {
    args.push(opts.startUrl);
  }

  const child = spawn(chosen.executablePath, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  child.unref();

  const deadline = Date.now() + (opts.waitTimeoutMs ?? 15000);
  while (Date.now() < deadline) {
    const info = await probeCdpEndpoint(cdpUrl, 1000);
    if (info) {
      return {
        cdpUrl,
        executablePath: chosen.executablePath,
        userDataDir,
        pid: child.pid,
        version: info,
      };
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  throw new Error(
    `Launched ${chosen.name} (${chosen.executablePath}), but CDP at ${cdpUrl} did not become ready within ${
      opts.waitTimeoutMs ?? 15000
    }ms. If using the default profile on Chrome 136+, close all Chrome windows or omit --use-default-profile so a dedicated persistent profile is used.`
  );
}

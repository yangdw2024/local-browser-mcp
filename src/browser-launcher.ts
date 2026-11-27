import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { BrowserDiscoveryResult, CdpVersionInfo } from "./types.js";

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

export interface LaunchBrowserOptions {
  port?: number;
  channel?: "chrome" | "edge" | "brave" | "chromium";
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
  const port = opts.port ?? 9222;
  const cdpUrl = `http://127.0.0.1:${port}`;

  // If already running and reachable, reuse it immediately
  const existing = await probeCdpEndpoint(cdpUrl, 1500);
  if (existing) {
    return {
      cdpUrl,
      executablePath: opts.browserPath ?? "(already running)",
      userDataDir: opts.userDataDir ?? "(existing browser session)",
      pid: undefined,
      version: existing,
    };
  }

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

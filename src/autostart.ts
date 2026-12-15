import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface AutostartStatus {
  platform: NodeJS.Platform;
  supported: boolean;
  installed: boolean;
  method: "windows-schtasks" | "macos-launchd" | "linux-systemd-user" | "unsupported";
  taskName: string;
  targetPath: string;
  detail?: string;
}

const WIN_TASK_NAME = "LocalBrowserMcpGateway";
const MAC_LABEL = "io.github.yangdw2024.local-browser-mcp";
const LINUX_UNIT = "local-browser-mcp-gateway.service";

function resolveDefaultCliJsPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "cli.js");
}

function getWindowsLauncherVbsPath(home = os.homedir()): string {
  return path.join(home, ".local-browser-mcp", "start-gateway-hidden.vbs");
}

function getMacPlistPath(home = os.homedir()): string {
  return path.join(home, "Library", "LaunchAgents", `${MAC_LABEL}.plist`);
}

function getLinuxUnitPath(home = os.homedir()): string {
  return path.join(home, ".config", "systemd", "user", LINUX_UNIT);
}

export function getAutostartStatus(opts: { platform?: NodeJS.Platform; home?: string } = {}): AutostartStatus {
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? os.homedir();

  if (platform === "win32") {
    const vbsPath = getWindowsLauncherVbsPath(home);
    let installed = false;
    let detail = "";
    try {
      const res = spawnSync("schtasks", ["/Query", "/TN", WIN_TASK_NAME, "/FO", "LIST"], {
        encoding: "utf8",
        timeout: 4000,
        windowsHide: true,
        shell: false,
      });
      installed = res.status === 0;
      if (installed) {
        const statusLine = (res.stdout || "")
          .split(/\r?\n/)
          .find((l) => /Status:|状态:/i.test(l));
        detail = statusLine?.trim() || "Scheduled task registered (ONLOGON)";
      }
    } catch {
      installed = false;
    }
    return {
      platform,
      supported: true,
      installed,
      method: "windows-schtasks",
      taskName: WIN_TASK_NAME,
      targetPath: vbsPath,
      detail,
    };
  }

  if (platform === "darwin") {
    const plistPath = getMacPlistPath(home);
    return {
      platform,
      supported: true,
      installed: fs.existsSync(plistPath),
      method: "macos-launchd",
      taskName: MAC_LABEL,
      targetPath: plistPath,
    };
  }

  if (platform === "linux") {
    const unitPath = getLinuxUnitPath(home);
    return {
      platform,
      supported: true,
      installed: fs.existsSync(unitPath),
      method: "linux-systemd-user",
      taskName: LINUX_UNIT,
      targetPath: unitPath,
    };
  }

  return {
    platform,
    supported: false,
    installed: false,
    method: "unsupported",
    taskName: "",
    targetPath: "",
  };
}

export function installAutostart(opts: {
  platform?: NodeJS.Platform;
  home?: string;
  nodePath?: string;
  cliPath?: string;
  configPath?: string;
  dryRun?: boolean;
} = {}): AutostartStatus & { ok: boolean; commandPreview?: string } {
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? os.homedir();
  const nodeBin = opts.nodePath ?? process.execPath;
  const cliJs = opts.cliPath ?? resolveDefaultCliJsPath();
  const extraConfig = opts.configPath ? ` --config "${opts.configPath}"` : "";

  if (platform === "win32") {
    const vbsPath = getWindowsLauncherVbsPath(home);
    const cmdLine = `"${nodeBin}" "${cliJs}" gateway${extraConfig}`;
    // WindowStyle = 0 runs completely hidden (zero flashing console window at Windows login)
    const vbsContent = [
      'Set WshShell = CreateObject("WScript.Shell")',
      `WshShell.Run "${cmdLine.replace(/"/g, '""')}", 0, False`,
      "",
    ].join("\r\n");

    const taskCmd = `wscript.exe "${vbsPath}"`;
    if (!opts.dryRun) {
      fs.mkdirSync(path.dirname(vbsPath), { recursive: true });
      fs.writeFileSync(vbsPath, vbsContent, "utf8");
      const res = spawnSync(
        "schtasks",
        ["/Create", "/F", "/SC", "ONLOGON", "/TN", WIN_TASK_NAME, "/TR", taskCmd],
        {
          encoding: "utf8",
          timeout: 8000,
          windowsHide: true,
          shell: false,
        }
      );
      if (res.status !== 0) {
        throw new Error(`schtasks /Create failed: ${(res.stderr || res.stdout || "").trim()}`);
      }
    }

    return {
      ok: true,
      platform,
      supported: true,
      installed: true,
      method: "windows-schtasks",
      taskName: WIN_TASK_NAME,
      targetPath: vbsPath,
      detail: "Scheduled ONLOGON hidden launcher registered",
      commandPreview: taskCmd,
    };
  }

  if (platform === "darwin") {
    const plistPath = getMacPlistPath(home);
    const programArgs = [nodeBin, cliJs, "gateway", ...(opts.configPath ? ["--config", opts.configPath] : [])];
    const plistXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${MAC_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${programArgs.map((a) => `    <string>${a}</string>`).join("\n")}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
`;
    if (!opts.dryRun) {
      fs.mkdirSync(path.dirname(plistPath), { recursive: true });
      fs.writeFileSync(plistPath, plistXml, "utf8");
      spawnSync("launchctl", ["load", "-w", plistPath], { encoding: "utf8", timeout: 5000 });
    }
    return {
      ok: true,
      platform,
      supported: true,
      installed: true,
      method: "macos-launchd",
      taskName: MAC_LABEL,
      targetPath: plistPath,
    };
  }

  if (platform === "linux") {
    const unitPath = getLinuxUnitPath(home);
    const execStart = `"${nodeBin}" "${cliJs}" gateway${extraConfig}`;
    const unit = `[Unit]
Description=Local Browser MCP OAuth 2.1 Gateway
After=network-online.target

[Service]
ExecStart=${execStart}
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`;
    if (!opts.dryRun) {
      fs.mkdirSync(path.dirname(unitPath), { recursive: true });
      fs.writeFileSync(unitPath, unit, "utf8");
      spawnSync("systemctl", ["--user", "daemon-reload"], { encoding: "utf8", timeout: 5000 });
      spawnSync("systemctl", ["--user", "enable", "--now", LINUX_UNIT], { encoding: "utf8", timeout: 5000 });
    }
    return {
      ok: true,
      platform,
      supported: true,
      installed: true,
      method: "linux-systemd-user",
      taskName: LINUX_UNIT,
      targetPath: unitPath,
    };
  }

  throw new Error(`Autostart is not supported on platform "${platform}".`);
}

export function uninstallAutostart(opts: {
  platform?: NodeJS.Platform;
  home?: string;
  dryRun?: boolean;
} = {}): AutostartStatus & { ok: boolean } {
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? os.homedir();

  if (platform === "win32") {
    const vbsPath = getWindowsLauncherVbsPath(home);
    if (!opts.dryRun) {
      spawnSync("schtasks", ["/Delete", "/F", "/TN", WIN_TASK_NAME], {
        encoding: "utf8",
        timeout: 6000,
        windowsHide: true,
        shell: false,
      });
      try {
        if (fs.existsSync(vbsPath)) fs.unlinkSync(vbsPath);
      } catch {
        // ignore
      }
    }
    return {
      ok: true,
      platform,
      supported: true,
      installed: false,
      method: "windows-schtasks",
      taskName: WIN_TASK_NAME,
      targetPath: vbsPath,
    };
  }

  if (platform === "darwin") {
    const plistPath = getMacPlistPath(home);
    if (!opts.dryRun) {
      spawnSync("launchctl", ["unload", "-w", plistPath], { encoding: "utf8", timeout: 5000 });
      try {
        if (fs.existsSync(plistPath)) fs.unlinkSync(plistPath);
      } catch {
        // ignore
      }
    }
    return {
      ok: true,
      platform,
      supported: true,
      installed: false,
      method: "macos-launchd",
      taskName: MAC_LABEL,
      targetPath: plistPath,
    };
  }

  if (platform === "linux") {
    const unitPath = getLinuxUnitPath(home);
    if (!opts.dryRun) {
      spawnSync("systemctl", ["--user", "disable", "--now", LINUX_UNIT], { encoding: "utf8", timeout: 5000 });
      try {
        if (fs.existsSync(unitPath)) fs.unlinkSync(unitPath);
      } catch {
        // ignore
      }
    }
    return {
      ok: true,
      platform,
      supported: true,
      installed: false,
      method: "linux-systemd-user",
      taskName: LINUX_UNIT,
      targetPath: unitPath,
    };
  }

  return {
    ok: false,
    platform,
    supported: false,
    installed: false,
    method: "unsupported",
    taskName: "",
    targetPath: "",
  };
}

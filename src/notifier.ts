import { spawn } from "node:child_process";
import type { NotifierConfig } from "./types.js";

export interface TaskNotificationPayload {
  taskId: string;
  agent: string;
  status: string;
  workspaceId: string;
  elapsedMs: number;
  exitCode: number | null;
  gitDiffStat?: string | null;
  tailOutput?: string;
}

export interface NotificationResult {
  ok: boolean;
  ts: string;
  channel: string;
  statusCode?: number;
  error?: string;
}

function formatTaskMessage(p: TaskNotificationPayload): { title: string; body: string } {
  const sec = (p.elapsedMs / 1000).toFixed(1);
  const badge = p.status === "completed" ? "[OK]" : `[${p.status.toUpperCase()}]`;
  const title = `${badge} ${p.agent} (${p.workspaceId}) #${p.taskId}`;
  const lines = [
    title,
    `Status: ${p.status} | Exit: ${p.exitCode ?? "-"} | Elapsed: ${sec}s`,
  ];
  if (p.gitDiffStat) {
    lines.push(`Git: ${p.gitDiffStat}`);
  }
  const tail = (p.tailOutput || "").trim().split(/\r?\n/).slice(-6).join("\n").slice(0, 400);
  if (tail) {
    lines.push("---", tail);
  }
  return { title, body: lines.join("\n") };
}

export function buildWebhookBody(
  cfg: NotifierConfig,
  title: string,
  body: string,
  rawPayload?: TaskNotificationPayload
): Record<string, unknown> {
  const kind = cfg.webhookKind ?? "generic";
  switch (kind) {
    case "feishu":
      return { msg_type: "text", content: { text: body } };
    case "dingtalk":
      return { msgtype: "text", text: { content: body } };
    case "wecom":
      return { msgtype: "text", text: { content: body } };
    case "telegram":
      return {
        ...(cfg.telegramChatId ? { chat_id: cfg.telegramChatId } : {}),
        text: body,
      };
    case "serverchan":
      return { title, desp: body };
    default:
      return {
        event: "task_finished",
        title,
        text: body,
        ...(rawPayload ? { task: rawPayload } : {}),
      };
  }
}

export class TaskNotifier {
  private config: NotifierConfig;
  public lastResult: NotificationResult | null = null;

  constructor(config: NotifierConfig = {}) {
    this.config = { ...config };
  }

  getConfig(): NotifierConfig {
    return { ...this.config };
  }

  updateConfig(next: Partial<NotifierConfig>): NotifierConfig {
    this.config = { ...this.config, ...next };
    return this.getConfig();
  }

  async notifyTaskFinished(payload: TaskNotificationPayload): Promise<NotificationResult | null> {
    if (!this.config.enabled) return null;
    const { title, body } = formatTaskMessage(payload);

    if (this.config.desktopToast) {
      this.emitDesktopToast(title, body);
    }

    const url = (this.config.webhookUrl || "").trim();
    if (!url) {
      this.lastResult = {
        ok: true,
        ts: new Date().toISOString(),
        channel: this.config.desktopToast ? "desktop-toast" : "none",
      };
      return this.lastResult;
    }

    return this.postWebhook(url, title, body, payload);
  }

  async sendTestNotification(): Promise<NotificationResult> {
    const title = "[TEST] local-browser-mcp Notifier Connected";
    const body = `${title}\nTime: ${new Date().toISOString()}\nAsync task completion alerts are active.`;
    if (this.config.desktopToast) {
      this.emitDesktopToast(title, body);
    }
    const url = (this.config.webhookUrl || "").trim();
    if (!url) {
      this.lastResult = {
        ok: Boolean(this.config.desktopToast),
        ts: new Date().toISOString(),
        channel: this.config.desktopToast ? "desktop-toast" : "none",
        ...(this.config.desktopToast ? {} : { error: "No webhookUrl or desktopToast configured." }),
      };
      return this.lastResult;
    }
    return this.postWebhook(url, title, body);
  }

  private async postWebhook(
    url: string,
    title: string,
    body: string,
    rawPayload?: TaskNotificationPayload
  ): Promise<NotificationResult> {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Error(`Unsupported webhook protocol: ${parsed.protocol}`);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      timer.unref?.();
      try {
        const resp = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json; charset=utf-8" },
          body: JSON.stringify(buildWebhookBody(this.config, title, body, rawPayload)),
          signal: controller.signal,
        });
        this.lastResult = {
          ok: resp.ok,
          ts: new Date().toISOString(),
          channel: this.config.webhookKind ?? "generic",
          statusCode: resp.status,
          ...(resp.ok ? {} : { error: `HTTP ${resp.status}` }),
        };
        return this.lastResult;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      this.lastResult = {
        ok: false,
        ts: new Date().toISOString(),
        channel: this.config.webhookKind ?? "generic",
        error: err instanceof Error ? err.message : String(err),
      };
      return this.lastResult;
    }
  }

  private emitDesktopToast(title: string, body: string): void {
    try {
      const safeTitle = title.replace(/['"\r\n]/g, " ").slice(0, 80);
      const safeBody = body.replace(/['"\r\n]/g, " ").slice(0, 180);
      if (process.platform === "win32") {
        const ps = `[void][System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms');$n=New-Object System.Windows.Forms.NotifyIcon;$n.Icon=[System.Drawing.SystemIcons]::Information;$n.Visible=$true;$n.ShowBalloonTip(5000,'${safeTitle}','${safeBody}',[System.Windows.Forms.ToolTipIcon]::Info);Start-Sleep -Milliseconds 1500;$n.Dispose()`;
        const child = spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", ps], {
          windowsHide: true,
          stdio: "ignore",
        });
        child.unref();
      } else if (process.platform === "darwin") {
        const child = spawn("osascript", ["-e", `display notification "${safeBody}" with title "${safeTitle}"`], {
          stdio: "ignore",
        });
        child.unref();
      } else {
        const child = spawn("notify-send", [safeTitle, safeBody], { stdio: "ignore" });
        child.unref();
      }
    } catch {
      // ignore desktop toast failures
    }
  }
}

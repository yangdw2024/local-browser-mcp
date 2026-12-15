import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type AuditOutcome = "ok" | "denied" | "error" | "route_disabled" | "admin";

export interface AuditEvent {
  ts: string;
  reqId: string;
  route: string;
  method: string;
  rpcMethod?: string;
  toolName?: string;
  clientId?: string;
  status: number;
  durationMs: number;
  outcome: AuditOutcome;
  detail?: string;
}

export interface AuditLedgerOptions {
  filePath?: string | null;
  maxRing?: number;
  maxBytes?: number;
  maxFiles?: number;
}

export function getDefaultAuditLogPath(): string {
  return path.join(os.homedir(), ".local-browser-mcp", "audit.jsonl");
}

export function extractRpcAuditMeta(body: unknown): { rpcMethod?: string; toolName?: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {};
  }
  const obj = body as Record<string, unknown>;
  const rpcMethod = typeof obj.method === "string" ? obj.method.slice(0, 64) : undefined;
  let toolName: string | undefined;
  if (rpcMethod === "tools/call" && obj.params && typeof obj.params === "object" && !Array.isArray(obj.params)) {
    const name = (obj.params as Record<string, unknown>).name;
    if (typeof name === "string") {
      toolName = name.slice(0, 80);
    }
  }
  return { rpcMethod, toolName };
}

export class AuditLedger {
  public readonly filePath: string | null;
  private readonly maxRing: number;
  private readonly maxBytes: number;
  private readonly maxFiles: number;
  private readonly ring: AuditEvent[] = [];
  private writeChain: Promise<void> = Promise.resolve();
  private writesSinceRotateCheck = 0;

  constructor(opts: AuditLedgerOptions = {}) {
    this.filePath = opts.filePath === null ? null : opts.filePath || getDefaultAuditLogPath();
    this.maxRing = Math.min(Math.max(20, opts.maxRing ?? 200), 2000);
    this.maxBytes = Math.min(Math.max(64 * 1024, opts.maxBytes ?? 5 * 1024 * 1024), 50 * 1024 * 1024);
    this.maxFiles = Math.min(Math.max(1, opts.maxFiles ?? 3), 10);
  }

  record(input: Omit<AuditEvent, "ts" | "reqId"> & { ts?: string; reqId?: string }): AuditEvent {
    const event: AuditEvent = {
      ts: input.ts ?? new Date().toISOString(),
      reqId: input.reqId ?? crypto.randomBytes(4).toString("hex"),
      route: input.route,
      method: input.method,
      ...(input.rpcMethod ? { rpcMethod: input.rpcMethod } : {}),
      ...(input.toolName ? { toolName: input.toolName } : {}),
      ...(input.clientId ? { clientId: input.clientId } : {}),
      status: input.status,
      durationMs: Math.max(0, Math.round(input.durationMs)),
      outcome: input.outcome,
      ...(input.detail ? { detail: input.detail.slice(0, 240) } : {}),
    };

    this.ring.push(event);
    if (this.ring.length > this.maxRing) {
      this.ring.splice(0, this.ring.length - this.maxRing);
    }

    if (this.filePath) {
      const target = this.filePath;
      const line = JSON.stringify(event) + "\n";
      this.writeChain = this.writeChain
        .then(async () => {
          await fs.promises.mkdir(path.dirname(target), { recursive: true });
          this.writesSinceRotateCheck += 1;
          if (this.writesSinceRotateCheck >= 25) {
            this.writesSinceRotateCheck = 0;
            await this.rotateIfNeeded(target);
          }
          await fs.promises.appendFile(target, line, { encoding: "utf8", mode: 0o600 });
        })
        .catch(() => {
          // Never crash gateway on audit disk I/O error
        });
    }

    return event;
  }

  getRecent(opts: { limit?: number; route?: string; toolName?: string } = {}): AuditEvent[] {
    const limit = Math.min(Math.max(1, opts.limit ?? 50), this.maxRing);
    const routeFilter = opts.route?.trim();
    const toolFilter = opts.toolName?.trim();
    const out: AuditEvent[] = [];
    for (let i = this.ring.length - 1; i >= 0 && out.length < limit; i--) {
      const ev = this.ring[i];
      if (routeFilter && ev.route !== routeFilter) continue;
      if (toolFilter && ev.toolName !== toolFilter) continue;
      out.push(ev);
    }
    return out;
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  private async rotateIfNeeded(target: string): Promise<void> {
    try {
      const st = await fs.promises.stat(target);
      if (st.size < this.maxBytes) return;
      for (let i = this.maxFiles - 1; i >= 1; i--) {
        const src = i === 1 ? target : `${target}.${i - 1}`;
        const dst = `${target}.${i}`;
        try {
          await fs.promises.rename(src, dst);
        } catch {
          // source may not exist yet
        }
      }
    } catch {
      // file does not exist yet
    }
  }
}

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeFileAtomicSync } from "./oauth.js";

export type TaskStatus = "queued" | "running" | "completed" | "failed" | "stopped" | "timed_out" | "interrupted";

export interface PersistedTaskRecord {
  taskId: string;
  agent: string;
  prompt: string;
  workspaceId: string;
  workdir: string;
  status: TaskStatus;
  startedAtMs: number;
  finishedAtMs?: number;
  exitCode: number | null;
  logTail: string;
  logChars: number;
  gitDiffStat?: string | null;
}

interface TasksStoreFile {
  version: 1;
  updatedAt: string;
  tasks: PersistedTaskRecord[];
}

export function getDefaultTasksStorePath(): string {
  return path.join(os.homedir(), ".local-browser-mcp", "tasks.json");
}

export class TaskStore {
  public readonly filePath: string | null;
  private readonly maxRecords: number;

  constructor(filePath?: string | null, maxRecords = 100) {
    this.filePath =
      filePath === null || filePath === "memory"
        ? null
        : filePath || getDefaultTasksStorePath();
    this.maxRecords = Math.min(Math.max(10, maxRecords), 500);
  }

  load(): PersistedTaskRecord[] {
    if (!this.filePath || !fs.existsSync(this.filePath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Partial<TasksStoreFile>;
      if (!Array.isArray(parsed.tasks)) return [];
      const now = Date.now();
      return parsed.tasks
        .filter((t): t is PersistedTaskRecord => Boolean(t && typeof t.taskId === "string"))
        .map((t) => {
          // Any task that was still running/queued when the previous gateway exited is marked interrupted
          if (t.status === "running" || t.status === "queued") {
            return {
              ...t,
              status: "interrupted" as const,
              finishedAtMs: t.finishedAtMs ?? now,
              logTail: (t.logTail || "") + "\n[task-governor] Gateway restarted while task was in progress.\n",
            };
          }
          return t;
        })
        .slice(0, this.maxRecords);
    } catch {
      return [];
    }
  }

  save(records: PersistedTaskRecord[]): void {
    if (!this.filePath) return;
    try {
      const sorted = [...records]
        .sort((a, b) => b.startedAtMs - a.startedAtMs)
        .slice(0, this.maxRecords);
      const payload: TasksStoreFile = {
        version: 1,
        updatedAt: new Date().toISOString(),
        tasks: sorted,
      };
      writeFileAtomicSync(this.filePath, JSON.stringify(payload, null, 2) + "\n", 0o600);
    } catch {
      // Best-effort persistence
    }
  }
}

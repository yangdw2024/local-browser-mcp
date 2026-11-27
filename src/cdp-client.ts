import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";
import { launchLocalBrowser, probeCdpEndpoint } from "./browser-launcher.js";
import type {
  CdpTargetInfo,
  CdpVersionInfo,
  ConsoleEntry,
  DownloadResult,
  NetworkEntry,
  ServerConfig,
  SnapshotNode,
  SnapshotResult,
} from "./types.js";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const KEY_DEFINITIONS: Record<
  string,
  { key: string; code: string; windowsVirtualKeyCode: number; text?: string }
> = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  Delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
  Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 },
};

const SNAPSHOT_SCRIPT = `(() => {
  const MAX_NODES = 300;
  const nodes = [];
  let truncated = false;
  let ref = 0;

  const INTERACTIVE_TAGS = new Set([
    'A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'DETAILS', 'SUMMARY', 'LABEL'
  ]);
  const INTERACTIVE_ROLES = new Set([
    'button', 'link', 'textbox', 'checkbox', 'radio', 'combobox', 'listbox',
    'menuitem', 'tab', 'switch', 'searchbox', 'slider', 'spinbutton'
  ]);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'PATH', 'META', 'LINK', 'HEAD']);

  function isVisible(el, rect) {
    if (!rect || (rect.width === 0 && rect.height === 0)) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    return true;
  }

  function directText(el) {
    let out = '';
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const t = (child.nodeValue || '').replace(/\\s+/g, ' ').trim();
        if (t) out += (out ? ' ' : '') + t;
      }
    }
    return out.slice(0, 200);
  }

  function isInteractive(el) {
    if (INTERACTIVE_TAGS.has(el.tagName)) return true;
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (INTERACTIVE_ROLES.has(role)) return true;
    if (el.hasAttribute('onclick') || el.getAttribute('contenteditable') === 'true') return true;
    const tabIndex = el.getAttribute('tabindex');
    if (tabIndex !== null && tabIndex !== '-1') return true;
    return false;
  }

  function walk(el, depth) {
    if (nodes.length >= MAX_NODES) {
      truncated = true;
      return;
    }
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
    if (SKIP_TAGS.has(el.tagName)) return;

    const rect = el.getBoundingClientRect();
    const visible = isVisible(el, rect);
    const interactive = isInteractive(el);
    const text = directText(el);
    const ariaLabel = el.getAttribute('aria-label') || el.getAttribute('title') || '';
    const isHeading = /^H[1-6]$/.test(el.tagName);

    if (visible && (interactive || text || ariaLabel || isHeading)) {
      ref += 1;
      const item = {
        ref,
        tag: el.tagName.toLowerCase(),
        depth,
        interactive,
        box: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        }
      };
      if (el.id) item.id = el.id;
      if (typeof el.className === 'string' && el.className.trim()) {
        item.classes = el.className.trim().split(/\\s+/).slice(0, 4).join(' ');
      }
      const role = el.getAttribute('role');
      if (role) item.role = role;
      if (ariaLabel) item.name = ariaLabel.slice(0, 120);
      if (text) item.text = text;
      if (el.tagName === 'A') {
        const href = el.href || el.getAttribute('href');
        if (href) item.href = String(href).slice(0, 300);
      }
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
        if (el.type) item.type = String(el.type);
        if (el.placeholder) item.placeholder = String(el.placeholder).slice(0, 80);
        if (el.type !== 'password' && el.value) item.value = String(el.value).slice(0, 80);
      }
      nodes.push(item);
    }

    for (const child of el.children) {
      walk(child, depth + 1);
      if (truncated) return;
    }
  }

  if (document.body) {
    walk(document.body, 0);
  }

  return {
    url: location.href,
    title: document.title,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    scroll: {
      x: Math.round(window.scrollX),
      y: Math.round(window.scrollY),
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight
    },
    truncated,
    totalNodes: nodes.length,
    nodes
  };
})()`;

class CdpTabConnection {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private closed = false;
  public consoleBuffer: ConsoleEntry[] = [];
  public networkBuffer: NetworkEntry[] = [];
  private networkIndex = new Map<string, NetworkEntry>();
  private eventListeners = new Set<(method: string, params: Record<string, unknown>) => void>();

  constructor(
    public readonly targetId: string,
    ws: WebSocket
  ) {
    this.ws = ws;
    ws.on("message", (raw) => this.handleMessage(raw.toString()));
    ws.on("close", () => this.handleClose("CDP WebSocket closed"));
    ws.on("error", (err) => this.handleClose(`CDP WebSocket error: ${err.message}`));
  }

  static async connect(targetId: string, wsUrl: string, timeoutMs: number): Promise<CdpTabConnection> {
    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        socket.terminate();
        reject(new Error(`Timed out connecting to CDP target ${targetId} (${wsUrl})`));
      }, timeoutMs);

      socket.once("open", () => {
        clearTimeout(timer);
        resolve(socket);
      });
      socket.once("error", (err) => {
        clearTimeout(timer);
        reject(new Error(`Failed to connect to CDP target ${targetId}: ${err.message}`));
      });
    });

    const conn = new CdpTabConnection(targetId, ws);
    await conn.enableDomains();
    return conn;
  }

  private async enableDomains(): Promise<void> {
    await Promise.allSettled([
      this.send("Page.enable"),
      this.send("Runtime.enable"),
      this.send("Network.enable"),
      this.send("DOM.enable"),
    ]);
  }

  isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  onEvent(listener: (method: string, params: Record<string, unknown>) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  async send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs: number = 30000
  ): Promise<T> {
    if (!this.isOpen()) {
      throw new Error(`CDP connection for tab ${this.targetId} is closed`);
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      this.ws.send(JSON.stringify({ id, method, params }), (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  close(): void {
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }

  private handleMessage(raw: string): void {
    let msg: {
      id?: number;
      result?: unknown;
      error?: { code?: number; message?: string };
      method?: string;
      params?: Record<string, unknown>;
    };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (typeof msg.id === "number") {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(`CDP error (${msg.error.code ?? "?"}): ${msg.error.message ?? "unknown"}`));
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }

    if (msg.method) {
      const params = msg.params ?? {};
      this.captureTelemetry(msg.method, params);
      for (const listener of this.eventListeners) {
        try {
          listener(msg.method, params);
        } catch {
          // ignore listener errors
        }
      }
    }
  }

  private captureTelemetry(method: string, params: Record<string, unknown>): void {
    if (method === "Runtime.consoleAPICalled") {
      const args = Array.isArray(params.args) ? params.args : [];
      const text = args
        .map((a: Record<string, unknown>) => {
          if (typeof a.value !== "undefined") return String(a.value);
          if (typeof a.description === "string") return a.description;
          return `[${String(a.type ?? "unknown")}]`;
        })
        .join(" ");
      this.consoleBuffer.push({
        level: String(params.type ?? "log"),
        text: text.slice(0, 2000),
        timestamp: Date.now(),
      });
      if (this.consoleBuffer.length > 200) this.consoleBuffer.shift();
    } else if (method === "Runtime.exceptionThrown") {
      const details = (params.exceptionDetails ?? {}) as Record<string, unknown>;
      const exception = (details.exception ?? {}) as Record<string, unknown>;
      this.consoleBuffer.push({
        level: "error",
        text: String(exception.description ?? details.text ?? "Uncaught exception").slice(0, 2000),
        timestamp: Date.now(),
        url: typeof details.url === "string" ? details.url : undefined,
      });
      if (this.consoleBuffer.length > 200) this.consoleBuffer.shift();
    } else if (method === "Network.requestWillBeSent") {
      const reqId = String(params.requestId ?? "");
      const req = (params.request ?? {}) as Record<string, unknown>;
      const entry: NetworkEntry = {
        requestId: reqId,
        url: String(req.url ?? ""),
        method: String(req.method ?? "GET"),
        timestamp: Date.now(),
      };
      this.networkIndex.set(reqId, entry);
      this.networkBuffer.push(entry);
      if (this.networkBuffer.length > 300) {
        const removed = this.networkBuffer.shift();
        if (removed) this.networkIndex.delete(removed.requestId);
      }
    } else if (method === "Network.responseReceived") {
      const reqId = String(params.requestId ?? "");
      const resp = (params.response ?? {}) as Record<string, unknown>;
      const entry = this.networkIndex.get(reqId);
      if (entry) {
        entry.status = typeof resp.status === "number" ? resp.status : undefined;
        entry.mimeType = typeof resp.mimeType === "string" ? resp.mimeType : undefined;
      }
    } else if (method === "Network.loadingFailed") {
      const reqId = String(params.requestId ?? "");
      const entry = this.networkIndex.get(reqId);
      if (entry) {
        entry.status = entry.status ?? 0;
        entry.failureText = String(params.errorText ?? "loading failed");
      }
    }
  }

  private handleClose(reason: string): void {
    this.closed = true;
    for (const [, req] of this.pending) {
      clearTimeout(req.timer);
      req.reject(new Error(reason));
    }
    this.pending.clear();
  }
}

export class LocalBrowserManager {
  private connections = new Map<string, CdpTabConnection>();
  private lastSnapshots = new Map<string, SnapshotResult>();
  private activeTabId: string | null = null;

  constructor(public readonly config: ServerConfig) {}

  private get cdpBase(): string {
    return this.config.cdpUrl.replace(/\/+$/, "");
  }

  async ensureConnected(): Promise<CdpVersionInfo> {
    const info = await probeCdpEndpoint(this.cdpBase, 2000);
    if (info) return info;

    if (this.config.autoLaunch) {
      const portMatch = this.cdpBase.match(/:(\d+)$/);
      const port = portMatch ? Number(portMatch[1]) : 9222;
      const launched = await launchLocalBrowser({
        port,
        channel: this.config.browserChannel,
        browserPath: this.config.browserPath,
        userDataDir: this.config.userDataDir,
        profileDirectory: this.config.profileDirectory,
        waitTimeoutMs: this.config.connectTimeoutMs,
      });
      return launched.version;
    }

    throw new Error(
      `Cannot reach local browser CDP endpoint at ${this.cdpBase}. ` +
        `Start your browser with remote debugging enabled (run: npx local-browser-mcp launch) ` +
        `or pass --auto-launch to start it automatically.`
    );
  }

  async listTabs(): Promise<CdpTargetInfo[]> {
    await this.ensureConnected();
    const res = await fetch(`${this.cdpBase}/json/list`);
    if (!res.ok) {
      throw new Error(`Failed to list browser tabs: HTTP ${res.status}`);
    }
    const all = (await res.json()) as CdpTargetInfo[];
    return all.filter((t) => t.type === "page");
  }

  async openTab(url: string = "about:blank"): Promise<CdpTargetInfo> {
    await this.ensureConnected();
    const encoded = encodeURIComponent(url);
    // Chrome 111+ requires PUT for /json/new; fallback to GET for older Chromium
    let res = await fetch(`${this.cdpBase}/json/new?${encoded}`, { method: "PUT" });
    if (res.status === 405) {
      res = await fetch(`${this.cdpBase}/json/new?${encoded}`, { method: "GET" });
    }
    if (!res.ok) {
      throw new Error(`Failed to open new tab: HTTP ${res.status}`);
    }
    const target = (await res.json()) as CdpTargetInfo;
    this.activeTabId = target.id;
    return target;
  }

  async closeTab(tabId?: string): Promise<{ closedTabId: string }> {
    const id = await this.resolveTabId(tabId);
    const conn = this.connections.get(id);
    if (conn) {
      conn.close();
      this.connections.delete(id);
    }
    this.lastSnapshots.delete(id);
    await fetch(`${this.cdpBase}/json/close/${id}`);
    if (this.activeTabId === id) {
      this.activeTabId = null;
    }
    return { closedTabId: id };
  }

  async activateTab(tabId: string): Promise<void> {
    await this.ensureConnected();
    await fetch(`${this.cdpBase}/json/activate/${tabId}`);
    this.activeTabId = tabId;
  }

  private async resolveTabId(tabId?: string): Promise<string> {
    const tabs = await this.listTabs();
    if (tabId) {
      const found = tabs.find((t) => t.id === tabId);
      if (!found) {
        throw new Error(`Tab "${tabId}" not found. Call browser_tabs to list current tabs.`);
      }
      this.activeTabId = found.id;
      return found.id;
    }
    if (this.activeTabId && tabs.some((t) => t.id === this.activeTabId)) {
      return this.activeTabId;
    }
    if (tabs.length === 0) {
      const created = await this.openTab("about:blank");
      return created.id;
    }
    // Prefer a normal http/https page over chrome:// or devtools://
    const preferred = tabs.find((t) => /^https?:\/\//i.test(t.url)) ?? tabs[0];
    this.activeTabId = preferred.id;
    return preferred.id;
  }

  private async getConnection(tabId?: string): Promise<CdpTabConnection> {
    const id = await this.resolveTabId(tabId);
    const existing = this.connections.get(id);
    if (existing && existing.isOpen()) {
      return existing;
    }

    const tabs = await this.listTabs();
    const target = tabs.find((t) => t.id === id);
    if (!target || !target.webSocketDebuggerUrl) {
      throw new Error(`Tab "${id}" has no WebSocket debugger URL.`);
    }
    const conn = await CdpTabConnection.connect(id, target.webSocketDebuggerUrl, this.config.connectTimeoutMs);
    this.connections.set(id, conn);
    return conn;
  }

  async navigate(
    url: string,
    opts: { tabId?: string; newTab?: boolean; waitUntil?: "load" | "domcontentloaded" | "none"; timeoutMs?: number } = {}
  ): Promise<{ tabId: string; url: string; title: string; challengeDetected: boolean }> {
    let targetId = opts.tabId;
    if (opts.newTab) {
      const created = await this.openTab("about:blank");
      targetId = created.id;
    }
    const conn = await this.getConnection(targetId);
    const waitUntil = opts.waitUntil ?? "load";
    const timeoutMs = opts.timeoutMs ?? 30000;

    let waitPromise: Promise<void> = Promise.resolve();
    if (waitUntil !== "none") {
      const eventName = waitUntil === "domcontentloaded" ? "Page.domContentEventFired" : "Page.loadEventFired";
      waitPromise = new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          off();
          resolve();
        }, timeoutMs);
        const off = conn.onEvent((method) => {
          if (method === eventName) {
            clearTimeout(timer);
            off();
            resolve();
          }
        });
      });
    }

    await conn.send("Page.navigate", { url }, timeoutMs);
    await waitPromise;
    // Small settle delay for client-side redirects / title update
    await new Promise((r) => setTimeout(r, 400));

    const meta = await this.evalExpression<{ url: string; title: string; challenge: boolean }>(
      conn,
      `(() => {
        const t = (document.title || '').toLowerCase();
        const body = (document.body?.innerText || '').slice(0, 1500).toLowerCase();
        const challenge =
          t.includes('just a moment') ||
          t.includes('attention required') ||
          t.includes('verify you are human') ||
          body.includes('checking your browser') ||
          body.includes('verify you are human') ||
          !!document.querySelector('#challenge-running, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]');
        return { url: location.href, title: document.title, challenge };
      })()`
    );

    return {
      tabId: conn.targetId,
      url: meta.url,
      title: meta.title,
      challengeDetected: meta.challenge,
    };
  }

  async snapshot(tabId?: string): Promise<SnapshotResult & { tabId: string }> {
    const conn = await this.getConnection(tabId);
    const result = await this.evalExpression<SnapshotResult>(conn, SNAPSHOT_SCRIPT);
    this.lastSnapshots.set(conn.targetId, result);
    return { ...result, tabId: conn.targetId };
  }

  async extractText(
    opts: { tabId?: string; selector?: string; maxChars?: number } = {}
  ): Promise<{ tabId: string; url: string; title: string; text: string; truncated: boolean }> {
    const conn = await this.getConnection(opts.tabId);
    const maxChars = opts.maxChars ?? 30000;
    const selectorJson = JSON.stringify(opts.selector ?? null);
    const data = await this.evalExpression<{ url: string; title: string; text: string; truncated: boolean }>(
      conn,
      `(() => {
        const sel = ${selectorJson};
        const root = sel ? document.querySelector(sel) : document.body;
        const raw = root ? (root.innerText || root.textContent || '') : '';
        const cleaned = raw.replace(/\\n{3,}/g, '\\n\\n').trim();
        const truncated = cleaned.length > ${maxChars};
        return {
          url: location.href,
          title: document.title,
          text: truncated ? cleaned.slice(0, ${maxChars}) : cleaned,
          truncated
        };
      })()`
    );
    return { ...data, tabId: conn.targetId };
  }

  private async resolvePoint(
    conn: CdpTabConnection,
    target: { ref?: number; selector?: string; x?: number; y?: number }
  ): Promise<{ x: number; y: number }> {
    if (typeof target.x === "number" && typeof target.y === "number") {
      return { x: target.x, y: target.y };
    }
    if (typeof target.ref === "number") {
      const snap = this.lastSnapshots.get(conn.targetId);
      if (!snap) {
        throw new Error("No snapshot cached for this tab. Call browser_snapshot first.");
      }
      const node: SnapshotNode | undefined = snap.nodes.find((n) => n.ref === target.ref);
      if (!node) {
        throw new Error(`Ref ${target.ref} not found in the last snapshot. Call browser_snapshot again.`);
      }
      return {
        x: node.box.x + Math.max(1, Math.round(node.box.width / 2)),
        y: node.box.y + Math.max(1, Math.round(node.box.height / 2)),
      };
    }
    if (target.selector) {
      const selJson = JSON.stringify(target.selector);
      const pt = await this.evalExpression<{ x: number; y: number } | null>(
        conn,
        `(() => {
          const el = document.querySelector(${selJson});
          if (!el) return null;
          el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        })()`
      );
      if (!pt) {
        throw new Error(`Selector did not match any element: ${target.selector}`);
      }
      return pt;
    }
    throw new Error("Provide ref, selector, or x/y coordinates.");
  }

  async click(opts: { tabId?: string; ref?: number; selector?: string; x?: number; y?: number }): Promise<{
    tabId: string;
    x: number;
    y: number;
  }> {
    const conn = await this.getConnection(opts.tabId);
    const pt = await this.resolvePoint(conn, opts);

    await conn.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: pt.x,
      y: pt.y,
    });
    await conn.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: pt.x,
      y: pt.y,
      button: "left",
      clickCount: 1,
    });
    await conn.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: pt.x,
      y: pt.y,
      button: "left",
      clickCount: 1,
    });

    return { tabId: conn.targetId, x: pt.x, y: pt.y };
  }

  async type(opts: {
    tabId?: string;
    text: string;
    ref?: number;
    selector?: string;
    x?: number;
    y?: number;
    clearFirst?: boolean;
  }): Promise<{ tabId: string; length: number }> {
    const conn = await this.getConnection(opts.tabId);
    if (
      typeof opts.ref === "number" ||
      typeof opts.selector === "string" ||
      (typeof opts.x === "number" && typeof opts.y === "number")
    ) {
      await this.click({
        tabId: conn.targetId,
        ref: opts.ref,
        selector: opts.selector,
        x: opts.x,
        y: opts.y,
      });
    }
    if (opts.clearFirst) {
      await this.evalExpression(
        conn,
        `(() => {
          const el = document.activeElement;
          if (el && ('value' in el)) {
            el.value = '';
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }
        })()`
      );
    }
    await conn.send("Input.insertText", { text: opts.text });
    return { tabId: conn.targetId, length: opts.text.length };
  }

  async press(opts: { tabId?: string; key: string }): Promise<{ tabId: string; key: string }> {
    const conn = await this.getConnection(opts.tabId);
    const def = KEY_DEFINITIONS[opts.key];
    if (def) {
      await conn.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.windowsVirtualKeyCode,
        nativeVirtualKeyCode: def.windowsVirtualKeyCode,
        text: def.text,
      });
      await conn.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.windowsVirtualKeyCode,
        nativeVirtualKeyCode: def.windowsVirtualKeyCode,
      });
    } else if (opts.key.length === 1) {
      await conn.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: opts.key,
        text: opts.key,
      });
      await conn.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: opts.key,
      });
    } else {
      throw new Error(`Unsupported key: "${opts.key}"`);
    }
    return { tabId: conn.targetId, key: opts.key };
  }

  async scroll(opts: {
    tabId?: string;
    deltaX?: number;
    deltaY?: number;
    x?: number;
    y?: number;
  }): Promise<{ tabId: string; scrollX: number; scrollY: number }> {
    const conn = await this.getConnection(opts.tabId);
    const x = opts.x ?? 400;
    const y = opts.y ?? 300;
    const deltaX = opts.deltaX ?? 0;
    const deltaY = opts.deltaY ?? 600;

    await conn.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX,
      deltaY,
    });

    await new Promise((r) => setTimeout(r, 150));
    const pos = await this.evalExpression<{ scrollX: number; scrollY: number }>(
      conn,
      `({ scrollX: Math.round(window.scrollX), scrollY: Math.round(window.scrollY) })`
    );
    return { tabId: conn.targetId, ...pos };
  }

  async screenshot(opts: {
    tabId?: string;
    format?: "png" | "jpeg";
    fullPage?: boolean;
    clip?: { x: number; y: number; width: number; height: number; scale?: number };
  } = {}): Promise<{ tabId: string; mimeType: string; dataBase64: string }> {
    const conn = await this.getConnection(opts.tabId);
    const format = opts.format ?? "png";
    const params: Record<string, unknown> = {
      format,
      fromSurface: true,
    };
    if (format === "jpeg") {
      params.quality = 85;
    }
    if (opts.fullPage) {
      params.captureBeyondViewport = true;
    }
    if (opts.clip) {
      params.clip = {
        x: opts.clip.x,
        y: opts.clip.y,
        width: opts.clip.width,
        height: opts.clip.height,
        scale: opts.clip.scale ?? 1,
      };
    }

    const res = await conn.send<{ data: string }>("Page.captureScreenshot", params);
    return {
      tabId: conn.targetId,
      mimeType: format === "jpeg" ? "image/jpeg" : "image/png",
      dataBase64: res.data,
    };
  }

  async evaluate(opts: { tabId?: string; expression: string }): Promise<{ tabId: string; value: unknown }> {
    const conn = await this.getConnection(opts.tabId);
    const value = await this.evalExpression<unknown>(conn, opts.expression);
    return { tabId: conn.targetId, value };
  }

  async waitForHuman(opts: {
    tabId?: string;
    reason?: string;
    urlContains?: string;
    selector?: string;
    timeoutMs?: number;
  } = {}): Promise<{ tabId: string; cleared: boolean; url: string; title: string; elapsedMs: number }> {
    const conn = await this.getConnection(opts.tabId);
    await this.activateTab(conn.targetId);

    const timeoutMs = opts.timeoutMs ?? 120000;
    const start = Date.now();
    const selJson = JSON.stringify(opts.selector ?? null);
    const urlSubJson = JSON.stringify(opts.urlContains ?? null);

    while (Date.now() - start < timeoutMs) {
      const state = await this.evalExpression<{
        url: string;
        title: string;
        challenge: boolean;
        selectorFound: boolean;
        urlMatched: boolean;
      }>(
        conn,
        `(() => {
          const sel = ${selJson};
          const urlSub = ${urlSubJson};
          const t = (document.title || '').toLowerCase();
          const body = (document.body?.innerText || '').slice(0, 1500).toLowerCase();
          const challenge =
            t.includes('just a moment') ||
            t.includes('attention required') ||
            t.includes('verify you are human') ||
            body.includes('checking your browser') ||
            body.includes('verify you are human') ||
            !!document.querySelector('#challenge-running, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]');
          return {
            url: location.href,
            title: document.title,
            challenge,
            selectorFound: sel ? !!document.querySelector(sel) : true,
            urlMatched: urlSub ? location.href.includes(urlSub) : true
          };
        })()`
      );

      if (!state.challenge && state.selectorFound && state.urlMatched) {
        return {
          tabId: conn.targetId,
          cleared: true,
          url: state.url,
          title: state.title,
          elapsedMs: Date.now() - start,
        };
      }

      await new Promise((r) => setTimeout(r, 1000));
    }

    const finalMeta = await this.evalExpression<{ url: string; title: string }>(
      conn,
      `({ url: location.href, title: document.title })`
    );
    return {
      tabId: conn.targetId,
      cleared: false,
      url: finalMeta.url,
      title: finalMeta.title,
      elapsedMs: Date.now() - start,
    };
  }

  /**
   * Downloads a URL (PDF, SI zip/docx, image, etc.) using the real browser's
   * authenticated session, cookies, TLS fingerprint, and institutional access.
   */
  async downloadFile(opts: {
    tabId?: string;
    url: string;
    savePath?: string;
    filename?: string;
    timeoutMs?: number;
  }): Promise<DownloadResult> {
    const conn = await this.getConnection(opts.tabId);
    const timeoutMs = opts.timeoutMs ?? 60000;
    const urlJson = JSON.stringify(opts.url);

    // Fetch inside the real page context so Cloudflare cookies, campus proxy session,
    // Referer, and browser TLS fingerprint are preserved automatically.
    const fetched = await this.evalExpression<{
      ok: boolean;
      status: number;
      finalUrl: string;
      contentType: string;
      contentDisposition: string;
      base64?: string;
      error?: string;
    }>(
      conn,
      `(async () => {
        try {
          const resp = await fetch(${urlJson}, {
            method: 'GET',
            credentials: 'include',
            redirect: 'follow'
          });
          const ct = resp.headers.get('content-type') || 'application/octet-stream';
          const cd = resp.headers.get('content-disposition') || '';
          if (!resp.ok) {
            return { ok: false, status: resp.status, finalUrl: resp.url, contentType: ct, contentDisposition: cd, error: 'HTTP ' + resp.status };
          }
          const buf = await resp.arrayBuffer();
          const bytes = new Uint8Array(buf);
          const CHUNK = 0x8000;
          let binary = '';
          for (let i = 0; i < bytes.length; i += CHUNK) {
            binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
          }
          return {
            ok: true,
            status: resp.status,
            finalUrl: resp.url,
            contentType: ct,
            contentDisposition: cd,
            base64: btoa(binary)
          };
        } catch (err) {
          return {
            ok: false,
            status: 0,
            finalUrl: ${urlJson},
            contentType: '',
            contentDisposition: '',
            error: String(err && err.message ? err.message : err)
          };
        }
      })()`,
      timeoutMs
    );

    if (!fetched.ok || !fetched.base64) {
      throw new Error(
        `Browser fetch failed for ${opts.url} (status ${fetched.status}): ${fetched.error ?? "unknown error"}. ` +
          `Tip: Navigate to the publisher domain first so same-origin credentials and Cloudflare clearance apply, or solve any CAPTCHA via browser_wait_for_human.`
      );
    }

    const buffer = Buffer.from(fetched.base64, "base64");
    const inferredName =
      opts.filename ||
      extractFilenameFromDisposition(fetched.contentDisposition) ||
      inferFilenameFromUrl(fetched.finalUrl, fetched.contentType);

    let targetPath: string;
    if (opts.savePath) {
      const resolved = path.resolve(opts.savePath);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        targetPath = path.join(resolved, inferredName);
      } else {
        targetPath = resolved;
      }
    } else {
      fs.mkdirSync(this.config.downloadDir, { recursive: true });
      targetPath = path.join(this.config.downloadDir, inferredName);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, buffer);

    return {
      url: opts.url,
      finalUrl: fetched.finalUrl,
      status: fetched.status,
      contentType: fetched.contentType,
      filename: path.basename(targetPath),
      savedPath: targetPath,
      sizeBytes: buffer.length,
      method: "browser-fetch",
    };
  }

  async getConsole(opts: { tabId?: string; limit?: number } = {}): Promise<{ tabId: string; entries: ConsoleEntry[] }> {
    const conn = await this.getConnection(opts.tabId);
    const limit = opts.limit ?? 50;
    return {
      tabId: conn.targetId,
      entries: conn.consoleBuffer.slice(-limit),
    };
  }

  async getNetwork(opts: { tabId?: string; limit?: number } = {}): Promise<{ tabId: string; entries: NetworkEntry[] }> {
    const conn = await this.getConnection(opts.tabId);
    const limit = opts.limit ?? 50;
    return {
      tabId: conn.targetId,
      entries: conn.networkBuffer.slice(-limit),
    };
  }

  async getCookies(opts: { tabId?: string; urls?: string[] } = {}): Promise<{ tabId: string; cookies: unknown[] }> {
    const conn = await this.getConnection(opts.tabId);
    const params: Record<string, unknown> = {};
    if (opts.urls && opts.urls.length > 0) {
      params.urls = opts.urls;
    }
    const res = await conn.send<{ cookies: unknown[] }>("Network.getCookies", params);
    return { tabId: conn.targetId, cookies: res.cookies ?? [] };
  }

  private async evalExpression<T>(
    conn: CdpTabConnection,
    expression: string,
    timeoutMs: number = 30000
  ): Promise<T> {
    const res = await conn.send<{
      result?: { type: string; value?: T; description?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>(
      "Runtime.evaluate",
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      timeoutMs
    );

    if (res.exceptionDetails) {
      const msg =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        "JavaScript evaluation threw an exception";
      throw new Error(msg);
    }

    return res.result?.value as T;
  }

  dispose(): void {
    for (const [, conn] of this.connections) {
      conn.close();
    }
    this.connections.clear();
  }
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 180) || "download.bin";
}

export function extractFilenameFromDisposition(cd: string): string | null {
  if (!cd) return null;
  const starMatch = cd.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i);
  if (starMatch) {
    try {
      return sanitizeFilename(decodeURIComponent(starMatch[1].trim().replace(/^["']|["']$/g, "")));
    } catch {
      return sanitizeFilename(starMatch[1].trim());
    }
  }
  const plainMatch = cd.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
  if (plainMatch) {
    return sanitizeFilename(plainMatch[1].trim());
  }
  return null;
}

export function inferFilenameFromUrl(urlStr: string, contentType: string): string {
  let base = "download";
  try {
    const u = new URL(urlStr);
    const segs = u.pathname.split("/").filter(Boolean);
    if (segs.length > 0) {
      base = decodeURIComponent(segs[segs.length - 1]);
    }
  } catch {
    // ignore
  }
  base = sanitizeFilename(base);
  if (!path.extname(base)) {
    const ct = contentType.toLowerCase();
    if (ct.includes("pdf")) base += ".pdf";
    else if (ct.includes("zip")) base += ".zip";
    else if (ct.includes("wordprocessingml")) base += ".docx";
    else if (ct.includes("msword")) base += ".doc";
    else if (ct.includes("spreadsheetml")) base += ".xlsx";
    else if (ct.includes("html")) base += ".html";
    else if (ct.includes("json")) base += ".json";
    else if (ct.includes("png")) base += ".png";
    else if (ct.includes("jpeg")) base += ".jpg";
    else if (ct.includes("csv")) base += ".csv";
    else if (ct.includes("text/plain")) base += ".txt";
  }
  return base;
}

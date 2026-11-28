import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import {
  browserMatchesChannel,
  discoverBrowserEcosystem,
  launchLocalBrowser,
  resolveBrowserEndpoint,
  type BrowserEcosystemReport,
} from "./browser-launcher.js";
import { loadPreferences, savePreferences } from "./preferences.js";
import type {
  BrowserPreferenceChannel,
  CdpTargetInfo,
  CdpVersionInfo,
  ConsoleEntry,
  DownloadResult,
  ExtractedLink,
  NetworkEntry,
  ServerConfig,
  SnapshotNode,
  SnapshotResult,
  UserPreferences,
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

class TabSession {
  public consoleBuffer: ConsoleEntry[] = [];
  public networkBuffer: NetworkEntry[] = [];
  private networkIndex = new Map<string, NetworkEntry>();
  private eventListeners = new Set<(method: string, params: Record<string, unknown>) => void>();

  constructor(
    public readonly targetId: string,
    public readonly sessionId: string,
    private readonly browser: CdpBrowserConnection
  ) {}

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs: number = 30000
  ): Promise<T> {
    return this.browser.send<T>(method, params, this.sessionId, timeoutMs);
  }

  onEvent(listener: (method: string, params: Record<string, unknown>) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  dispatchEvent(method: string, params: Record<string, unknown>): void {
    this.captureTelemetry(method, params);
    for (const listener of this.eventListeners) {
      try {
        listener(method, params);
      } catch {
        // ignore listener errors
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
}

class CdpBrowserConnection {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private closed = false;
  private sessionsBySessionId = new Map<string, TabSession>();
  private sessionsByTargetId = new Map<string, TabSession>();
  private browserEventListeners = new Set<(method: string, params: Record<string, unknown>) => void>();

  constructor(
    public readonly wsUrl: string,
    public readonly source: string,
    ws: WebSocket,
    private readonly onDisconnect: () => void
  ) {
    this.ws = ws;
    ws.on("message", (raw) => this.handleMessage(raw.toString()));
    ws.on("close", () => this.handleClose("CDP browser WebSocket closed"));
    ws.on("error", (err) => this.handleClose(`CDP browser WebSocket error: ${err.message}`));
  }

  onBrowserEvent(listener: (method: string, params: Record<string, unknown>) => void): () => void {
    this.browserEventListeners.add(listener);
    return () => this.browserEventListeners.delete(listener);
  }

  static async connect(
    wsUrl: string,
    source: string,
    timeoutMs: number,
    onDisconnect: () => void
  ): Promise<CdpBrowserConnection> {
    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        socket.terminate();
        reject(new Error(`Timed out connecting to browser CDP WebSocket (${wsUrl})`));
      }, timeoutMs);

      socket.once("open", () => {
        clearTimeout(timer);
        resolve(socket);
      });
      socket.once("error", (err) => {
        clearTimeout(timer);
        reject(new Error(`Failed to connect to browser CDP WebSocket (${wsUrl}): ${err.message}`));
      });
    });

    return new CdpBrowserConnection(wsUrl, source, ws, onDisconnect);
  }

  isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  async send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs: number = 30000
  ): Promise<T> {
    if (!this.isOpen()) {
      throw new Error("CDP browser connection is closed");
    }
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) {
      payload.sessionId = sessionId;
    }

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

      this.ws.send(JSON.stringify(payload), (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  async attachToTab(targetId: string): Promise<TabSession> {
    const existing = this.sessionsByTargetId.get(targetId);
    if (existing) return existing;

    const { sessionId } = await this.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const session = new TabSession(targetId, sessionId, this);
    this.sessionsBySessionId.set(sessionId, session);
    this.sessionsByTargetId.set(targetId, session);

    await Promise.allSettled([
      session.send("Page.enable"),
      session.send("Runtime.enable"),
      session.send("Network.enable"),
      session.send("DOM.enable"),
    ]);

    return session;
  }

  detachTarget(targetId: string): void {
    const session = this.sessionsByTargetId.get(targetId);
    if (session) {
      this.sessionsByTargetId.delete(targetId);
      this.sessionsBySessionId.delete(session.sessionId);
    }
  }

  close(): void {
    this.closed = true;
    this.sessionsBySessionId.clear();
    this.sessionsByTargetId.clear();
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }

  private handleMessage(raw: string): void {
    let msg: {
      id?: number;
      sessionId?: string;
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

    if (msg.method === "Target.detachedFromTarget" && msg.params) {
      const sid = String(msg.params.sessionId ?? "");
      const session = this.sessionsBySessionId.get(sid);
      if (session) {
        this.sessionsBySessionId.delete(sid);
        this.sessionsByTargetId.delete(session.targetId);
      }
      return;
    }

    if (msg.method && msg.sessionId) {
      const session = this.sessionsBySessionId.get(msg.sessionId);
      if (session) {
        session.dispatchEvent(msg.method, msg.params ?? {});
      }
      return;
    }

    if (msg.method) {
      const params = msg.params ?? {};
      for (const listener of this.browserEventListeners) {
        try {
          listener(msg.method, params);
        } catch {
          // ignore listener errors
        }
      }
    }
  }

  private handleClose(reason: string): void {
    this.closed = true;
    this.sessionsBySessionId.clear();
    this.sessionsByTargetId.clear();
    for (const [, req] of this.pending) {
      clearTimeout(req.timer);
      req.reject(new Error(reason));
    }
    this.pending.clear();
    this.onDisconnect();
  }
}

export class LocalBrowserManager {
  private browserConn: CdpBrowserConnection | null = null;
  private cachedVersion: CdpVersionInfo | null = null;
  private connectedChannel: BrowserPreferenceChannel = "auto";
  private lastSnapshots = new Map<string, SnapshotResult>();
  private activeTabId: string | null = null;

  constructor(public readonly config: ServerConfig) {}

  private get cdpBase(): string {
    const prefs = this.getEffectivePreferences();
    return (prefs.cdpUrl || this.config.cdpUrl).replace(/\/+$/, "");
  }

  getEffectivePreferences(): UserPreferences {
    const stored = loadPreferences(this.config.preferencesPath);
    const channel: BrowserPreferenceChannel =
      this.config.browserChannelExplicit && this.config.browserChannel
        ? this.config.browserChannel
        : stored.preferredChannel !== "auto"
          ? stored.preferredChannel
          : this.config.browserChannel ?? "auto";
    return {
      ...stored,
      preferredChannel: channel,
      preferredProfile: stored.preferredProfile ?? this.config.profileDirectory,
      downloadDir: stored.downloadDir ?? this.config.downloadDir,
      autoLaunch: stored.autoLaunch ?? this.config.autoLaunch,
    };
  }

  resetConnection(): void {
    if (this.browserConn) {
      this.browserConn.close();
      this.browserConn = null;
    }
    this.cachedVersion = null;
    this.activeTabId = null;
    this.lastSnapshots.clear();
  }

  async discoverEcosystem(): Promise<BrowserEcosystemReport> {
    return discoverBrowserEcosystem(this.cdpBase, this.config.preferencesPath);
  }

  async selectBrowser(opts: {
    channel: BrowserPreferenceChannel;
    profileDirectory?: string;
    downloadDir?: string;
  }): Promise<{ preferences: UserPreferences; ecosystem: BrowserEcosystemReport }> {
    const patch: Partial<UserPreferences> = {
      preferredChannel: opts.channel,
    };
    if ("profileDirectory" in opts) {
      patch.preferredProfile = opts.profileDirectory;
    }
    if ("downloadDir" in opts) {
      patch.downloadDir = opts.downloadDir;
    }
    const preferences = savePreferences(patch, this.config.preferencesPath);
    this.resetConnection();
    const ecosystem = await this.discoverEcosystem();
    return { preferences, ecosystem };
  }

  private async getBrowserConnection(): Promise<CdpBrowserConnection> {
    const prefs = this.getEffectivePreferences();
    const desiredChannel = prefs.preferredChannel;

    // If user switched preferred browser externally (e.g. via DSH Settings or GUI Wizard),
    // automatically drop mismatched connection and reconnect to the selected browser!
    if (this.browserConn && this.browserConn.isOpen()) {
      const currentHeader = this.cachedVersion?.Browser;
      const matchesDesired =
        desiredChannel === "auto" ||
        this.connectedChannel === desiredChannel ||
        (currentHeader && browserMatchesChannel(currentHeader, desiredChannel));

      if (matchesDesired) {
        return this.browserConn;
      }
      this.resetConnection();
    }

    const resolved = await resolveBrowserEndpoint(
      this.cdpBase,
      desiredChannel,
      2000
    );

    if (resolved) {
      try {
        const conn = await CdpBrowserConnection.connect(
          resolved.wsUrl,
          resolved.source,
          this.config.connectTimeoutMs,
          () => {
            this.browserConn = null;
            this.cachedVersion = null;
          }
        );
        this.browserConn = conn;
        this.connectedChannel = resolved.channel ?? desiredChannel;
        return conn;
      } catch {
        // Stale DevToolsActivePort or closed browser; fall through to auto-launch if enabled
      }
    }

    if (prefs.autoLaunch ?? this.config.autoLaunch) {
      const portMatch = this.cdpBase.match(/:(\d+)$/);
      const port = portMatch ? Number(portMatch[1]) : 9222;
      const launchChannel = desiredChannel !== "auto" ? desiredChannel : this.config.browserChannel;
      const launched = await launchLocalBrowser({
        port,
        channel: launchChannel,
        browserPath: this.config.browserPath,
        userDataDir: this.config.userDataDir,
        profileDirectory: prefs.preferredProfile ?? this.config.profileDirectory,
        waitTimeoutMs: this.config.connectTimeoutMs,
      });
      const conn = await CdpBrowserConnection.connect(
        launched.version.webSocketDebuggerUrl,
        "auto-launched",
        this.config.connectTimeoutMs,
        () => {
          this.browserConn = null;
          this.cachedVersion = null;
        }
      );
      this.browserConn = conn;
      this.connectedChannel = launchChannel ?? "auto";
      this.cachedVersion = launched.version;
      return conn;
    }

    throw new Error(
      `Cannot reach local browser CDP endpoint (${this.cdpBase} or DevToolsActivePort). ` +
        `Either open chrome://inspect/#remote-debugging (or edge://inspect/#remote-debugging) and enable remote debugging, ` +
        `or run \`npx local-browser-mcp ui\` / \`launch\`.`
    );
  }

  async ensureConnected(): Promise<CdpVersionInfo> {
    const conn = await this.getBrowserConnection();
    if (this.cachedVersion) return this.cachedVersion;

    const ver = await conn.send<{
      protocolVersion?: string;
      product?: string;
      userAgent?: string;
      jsVersion?: string;
    }>("Browser.getVersion");

    this.cachedVersion = {
      Browser: ver.product ?? "Chromium",
      "Protocol-Version": ver.protocolVersion ?? "1.3",
      "User-Agent": ver.userAgent ?? "",
      "V8-Version": ver.jsVersion,
      webSocketDebuggerUrl: conn.wsUrl,
    };
    return this.cachedVersion;
  }

  async listTabs(): Promise<CdpTargetInfo[]> {
    const conn = await this.getBrowserConnection();
    const res = await conn.send<{
      targetInfos?: Array<{
        targetId: string;
        type: string;
        title: string;
        url: string;
      }>;
    }>("Target.getTargets");

    const infos = res.targetInfos ?? [];
    return infos
      .filter((t) => t.type === "page")
      .map((t) => ({
        id: t.targetId,
        type: t.type,
        title: t.title,
        url: t.url,
      }));
  }

  async openTab(url: string = "about:blank"): Promise<CdpTargetInfo> {
    const conn = await this.getBrowserConnection();
    const { targetId } = await conn.send<{ targetId: string }>("Target.createTarget", { url });
    this.activeTabId = targetId;
    return { id: targetId, type: "page", title: "", url };
  }

  async closeTab(tabId?: string): Promise<{ closedTabId: string }> {
    const id = await this.resolveTabId(tabId);
    const conn = await this.getBrowserConnection();
    conn.detachTarget(id);
    this.lastSnapshots.delete(id);
    await conn.send("Target.closeTarget", { targetId: id });
    if (this.activeTabId === id) {
      this.activeTabId = null;
    }
    return { closedTabId: id };
  }

  async activateTab(tabId: string): Promise<void> {
    const conn = await this.getBrowserConnection();
    await conn.send("Target.activateTarget", { targetId: tabId });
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
    const preferred = tabs.find((t) => /^https?:\/\//i.test(t.url)) ?? tabs[0];
    this.activeTabId = preferred.id;
    return preferred.id;
  }

  private async getSession(tabId?: string): Promise<TabSession> {
    const id = await this.resolveTabId(tabId);
    const conn = await this.getBrowserConnection();
    return conn.attachToTab(id);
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
    const session = await this.getSession(targetId);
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
        const off = session.onEvent((method) => {
          if (method === eventName) {
            clearTimeout(timer);
            off();
            resolve();
          }
        });
      });
    }

    await session.send("Page.navigate", { url }, timeoutMs);
    await waitPromise;
    await new Promise((r) => setTimeout(r, 400));

    const meta = await this.evalExpression<{ url: string; title: string; challenge: boolean }>(
      session,
      `(() => {
        const t = (document.title || '').toLowerCase();
        const body = (document.body?.innerText || '').slice(0, 1500).toLowerCase();
        const challenge =
          t.includes('just a moment') ||
          t.includes('请稍候') ||
          t.includes('attention required') ||
          t.includes('verify you are human') ||
          body.includes('checking your browser') ||
          body.includes('verify you are human') ||
          body.includes('验证您是否是真人') ||
          body.includes('正在验证') ||
          !!document.querySelector('#challenge-running, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]');
        return { url: location.href, title: document.title, challenge };
      })()`
    );

    return {
      tabId: session.targetId,
      url: meta.url,
      title: meta.title,
      challengeDetected: meta.challenge,
    };
  }

  async snapshot(tabId?: string): Promise<SnapshotResult & { tabId: string }> {
    const session = await this.getSession(tabId);
    const result = await this.evalExpression<SnapshotResult>(session, SNAPSHOT_SCRIPT);
    this.lastSnapshots.set(session.targetId, result);
    return { ...result, tabId: session.targetId };
  }

  async extractText(
    opts: { tabId?: string; selector?: string; maxChars?: number } = {}
  ): Promise<{ tabId: string; url: string; title: string; text: string; truncated: boolean }> {
    const session = await this.getSession(opts.tabId);
    const maxChars = opts.maxChars ?? 30000;
    const selectorJson = JSON.stringify(opts.selector ?? null);
    const data = await this.evalExpression<{ url: string; title: string; text: string; truncated: boolean }>(
      session,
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
    return { ...data, tabId: session.targetId };
  }

  private async resolvePoint(
    session: TabSession,
    target: { ref?: number; selector?: string; x?: number; y?: number }
  ): Promise<{ x: number; y: number }> {
    if (typeof target.x === "number" && typeof target.y === "number") {
      return { x: target.x, y: target.y };
    }
    if (typeof target.ref === "number") {
      const snap = this.lastSnapshots.get(session.targetId);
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
        session,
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
    const session = await this.getSession(opts.tabId);
    const pt = await this.resolvePoint(session, opts);

    await session.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: pt.x,
      y: pt.y,
    });
    await session.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: pt.x,
      y: pt.y,
      button: "left",
      clickCount: 1,
    });
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: pt.x,
      y: pt.y,
      button: "left",
      clickCount: 1,
    });

    return { tabId: session.targetId, x: pt.x, y: pt.y };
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
    const session = await this.getSession(opts.tabId);
    if (
      typeof opts.ref === "number" ||
      typeof opts.selector === "string" ||
      (typeof opts.x === "number" && typeof opts.y === "number")
    ) {
      await this.click({
        tabId: session.targetId,
        ref: opts.ref,
        selector: opts.selector,
        x: opts.x,
        y: opts.y,
      });
    }
    if (opts.clearFirst) {
      await this.evalExpression(
        session,
        `(() => {
          const el = document.activeElement;
          if (el && ('value' in el)) {
            el.value = '';
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }
        })()`
      );
    }
    await session.send("Input.insertText", { text: opts.text });
    return { tabId: session.targetId, length: opts.text.length };
  }

  async press(opts: { tabId?: string; key: string }): Promise<{ tabId: string; key: string }> {
    const session = await this.getSession(opts.tabId);
    const def = KEY_DEFINITIONS[opts.key];
    if (def) {
      await session.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.windowsVirtualKeyCode,
        nativeVirtualKeyCode: def.windowsVirtualKeyCode,
        text: def.text,
      });
      await session.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.windowsVirtualKeyCode,
        nativeVirtualKeyCode: def.windowsVirtualKeyCode,
      });
    } else if (opts.key.length === 1) {
      await session.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: opts.key,
        text: opts.key,
      });
      await session.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: opts.key,
      });
    } else {
      throw new Error(`Unsupported key: "${opts.key}"`);
    }
    return { tabId: session.targetId, key: opts.key };
  }

  async scroll(opts: {
    tabId?: string;
    deltaX?: number;
    deltaY?: number;
    x?: number;
    y?: number;
  }): Promise<{ tabId: string; scrollX: number; scrollY: number }> {
    const session = await this.getSession(opts.tabId);
    const x = opts.x ?? 400;
    const y = opts.y ?? 300;
    const deltaX = opts.deltaX ?? 0;
    const deltaY = opts.deltaY ?? 600;

    await session.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX,
      deltaY,
    });

    await new Promise((r) => setTimeout(r, 150));
    const pos = await this.evalExpression<{ scrollX: number; scrollY: number }>(
      session,
      `({ scrollX: Math.round(window.scrollX), scrollY: Math.round(window.scrollY) })`
    );
    return { tabId: session.targetId, ...pos };
  }

  async screenshot(opts: {
    tabId?: string;
    format?: "png" | "jpeg";
    fullPage?: boolean;
    clip?: { x: number; y: number; width: number; height: number; scale?: number };
  } = {}): Promise<{ tabId: string; mimeType: string; dataBase64: string }> {
    const session = await this.getSession(opts.tabId);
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

    const res = await session.send<{ data: string }>("Page.captureScreenshot", params);
    return {
      tabId: session.targetId,
      mimeType: format === "jpeg" ? "image/jpeg" : "image/png",
      dataBase64: res.data,
    };
  }

  async evaluate(opts: { tabId?: string; expression: string }): Promise<{ tabId: string; value: unknown }> {
    const session = await this.getSession(opts.tabId);
    const value = await this.evalExpression<unknown>(session, opts.expression);
    return { tabId: session.targetId, value };
  }

  async waitForHuman(opts: {
    tabId?: string;
    reason?: string;
    urlContains?: string;
    selector?: string;
    timeoutMs?: number;
  } = {}): Promise<{ tabId: string; cleared: boolean; url: string; title: string; elapsedMs: number }> {
    const session = await this.getSession(opts.tabId);
    await this.activateTab(session.targetId);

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
        session,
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
          tabId: session.targetId,
          cleared: true,
          url: state.url,
          title: state.title,
          elapsedMs: Date.now() - start,
        };
      }

      await new Promise((r) => setTimeout(r, 1000));
    }

    const finalMeta = await this.evalExpression<{ url: string; title: string }>(
      session,
      `({ url: location.href, title: document.title })`
    );
    return {
      tabId: session.targetId,
      cleared: false,
      url: finalMeta.url,
      title: finalMeta.title,
      elapsedMs: Date.now() - start,
    };
  }

  async extractLinks(opts: { tabId?: string; includeOther?: boolean } = {}): Promise<{
    tabId: string;
    url: string;
    title: string;
    links: ExtractedLink[];
  }> {
    const session = await this.getSession(opts.tabId);
    const includeOther = Boolean(opts.includeOther);
    const data = await this.evalExpression<{
      url: string;
      title: string;
      links: ExtractedLink[];
    }>(
      session,
      `(() => {
        const seen = new Set();
        const links = [];
        function add(category, text, url, source) {
          if (!url || typeof url !== 'string') return;
          const cleanUrl = url.trim();
          if (!cleanUrl || cleanUrl.startsWith('javascript:') || cleanUrl.startsWith('#')) return;
          if (seen.has(cleanUrl)) return;
          seen.add(cleanUrl);
          links.push({ category, text: (text || '').replace(/\\s+/g, ' ').trim().slice(0, 160), url: cleanUrl, source });
        }

        for (const meta of document.querySelectorAll('meta[name="citation_pdf_url"], meta[name="citation_fulltext_html_url"]')) {
          const c = meta.getAttribute('content');
          if (c) add('pdf', meta.getAttribute('name') || 'citation_pdf_url', c, 'meta');
        }

        for (const a of document.querySelectorAll('a[href]')) {
          const href = a.href || a.getAttribute('href') || '';
          const text = (a.innerText || a.textContent || a.getAttribute('aria-label') || a.getAttribute('title') || '').trim();
          const lowUrl = href.toLowerCase();
          const lowText = text.toLowerCase();

          if (
            lowUrl.includes('/pdf') ||
            lowUrl.includes('.pdf') ||
            lowUrl.includes('epdf') ||
            lowText.includes('download pdf') ||
            lowText === 'pdf' ||
            lowText.includes('full text pdf')
          ) {
            add('pdf', text || 'PDF', href, 'anchor');
          } else if (
            lowUrl.includes('suppl') ||
            lowUrl.includes('supporting') ||
            lowUrl.includes('/si/') ||
            lowUrl.includes('moesm') ||
            lowText.includes('supporting information') ||
            lowText.includes('supplementary') ||
            lowText.includes('electronic supplementary') ||
            /\\bsi\\b/i.test(text)
          ) {
            add('si', text || 'Supporting Information', href, 'anchor');
          } else if (
            /\\.(zip|docx?|xlsx?|csv|cif|tar\\.gz|7z)(\\?|$)/i.test(lowUrl) ||
            lowText.includes('dataset') ||
            lowText.includes('source data')
          ) {
            add('dataset', text || 'Dataset', href, 'anchor');
          } else if (lowUrl.includes('doi.org/10.')) {
            add('doi', text || 'DOI', href, 'anchor');
          } else if (${includeOther}) {
            add('other', text || href, href, 'anchor');
          }
        }

        return { url: location.href, title: document.title, links: links.slice(0, 200) };
      })()`
    );
    return { ...data, tabId: session.targetId };
  }

  /**
   * Downloads a URL (PDF, SI zip/docx, image, etc.) using the real browser's
   * authenticated session, cookies, TLS fingerprint, and institutional access.
   * Falls back to native browser CDP download when in-page fetch() is blocked by CORS.
   */
  async downloadFile(opts: {
    tabId?: string;
    url: string;
    savePath?: string;
    filename?: string;
    timeoutMs?: number;
  }): Promise<DownloadResult> {
    const session = await this.getSession(opts.tabId);
    const timeoutMs = opts.timeoutMs ?? 60000;
    const urlJson = JSON.stringify(opts.url);
    const defaultDir = this.getEffectivePreferences().downloadDir || this.config.downloadDir;

    const fetched = await this.evalExpression<{
      ok: boolean;
      status: number;
      finalUrl: string;
      contentType: string;
      contentDisposition: string;
      base64?: string;
      error?: string;
    }>(
      session,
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

    if (fetched.ok && fetched.base64) {
      const buffer = Buffer.from(fetched.base64, "base64");
      const inferredName =
        opts.filename ||
        extractFilenameFromDisposition(fetched.contentDisposition) ||
        inferFilenameFromUrl(fetched.finalUrl, fetched.contentType);

      const targetPath = resolveDownloadTargetPath(opts.savePath, defaultDir, inferredName);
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

    // Fallback: native CDP browser download (handles cross-origin CDN redirects / CORS blocks)
    if (fetched.status === 0 || fetched.status === 403 || fetched.status === 401) {
      try {
        return await this.downloadViaCdp(session, opts.url, opts.savePath, defaultDir, opts.filename, timeoutMs);
      } catch (cdpErr) {
        throw new Error(
          `Browser fetch failed (${fetched.error ?? `HTTP ${fetched.status}`}) and CDP native download fallback failed: ${
            cdpErr instanceof Error ? cdpErr.message : String(cdpErr)
          }. Tip: Ensure you are logged in on this browser or solve any CAPTCHA via browser_wait_for_human.`
        );
      }
    }

    throw new Error(
      `Browser fetch failed for ${opts.url} (status ${fetched.status}): ${fetched.error ?? "unknown error"}. ` +
        `Tip: Navigate to the publisher domain first so same-origin credentials and Cloudflare clearance apply, or solve any CAPTCHA via browser_wait_for_human.`
    );
  }

  private async downloadViaCdp(
    session: TabSession,
    url: string,
    savePath: string | undefined,
    defaultDir: string,
    explicitFilename: string | undefined,
    timeoutMs: number
  ): Promise<DownloadResult> {
    const conn = await this.getBrowserConnection();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lbm-dl-"));
    let offBrowser: (() => void) | undefined;
    let offPage: (() => void) | undefined;

    try {
      try {
        await conn.send("Browser.setDownloadBehavior", {
          behavior: "allowAndName",
          downloadPath: tmpDir,
          eventsEnabled: true,
        });
      } catch {
        await session.send("Page.setDownloadBehavior", {
          behavior: "allow",
          downloadPath: tmpDir,
        });
      }

      let activeGuid: string | undefined;
      let suggestedFilename = explicitFilename || inferFilenameFromUrl(url, "");
      let finalUrl = url;

      const completionPromise = new Promise<{ guid?: string; filename: string; filePath?: string }>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`CDP download timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        const handleEvent = (method: string, params: Record<string, unknown>) => {
          if (method === "Browser.downloadWillBegin" || method === "Page.downloadWillBegin") {
            const guid = typeof params.guid === "string" ? params.guid : undefined;
            if (!activeGuid) {
              activeGuid = guid;
              if (typeof params.suggestedFilename === "string" && params.suggestedFilename) {
                suggestedFilename = explicitFilename || sanitizeFilename(params.suggestedFilename);
              }
              if (typeof params.url === "string" && params.url) {
                finalUrl = params.url;
              }
            }
          } else if (method === "Browser.downloadProgress" || method === "Page.downloadProgress") {
            const guid = typeof params.guid === "string" ? params.guid : undefined;
            if (activeGuid && guid && guid !== activeGuid) return;
            const state = String(params.state ?? "");
            if (state === "completed") {
              clearTimeout(timer);
              const fp = typeof params.filePath === "string" ? params.filePath : undefined;
              resolve({ guid, filename: suggestedFilename, filePath: fp });
            } else if (state === "canceled") {
              clearTimeout(timer);
              reject(new Error("Browser download was canceled"));
            }
          }
        };

        offBrowser = conn.onBrowserEvent(handleEvent);
        offPage = session.onEvent(handleEvent);
      });

      // Trigger download via temporary anchor click inside the authenticated page
      const urlJson = JSON.stringify(url);
      await this.evalExpression(
        session,
        `(() => {
          const a = document.createElement('a');
          a.href = ${urlJson};
          a.download = '';
          a.rel = 'noopener';
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
          setTimeout(() => a.remove(), 1000);
        })()`
      );

      const done = await completionPromise;

      // Locate downloaded file in tmpDir
      let srcFile = done.filePath && fs.existsSync(done.filePath) ? done.filePath : undefined;
      if (!srcFile) {
        const files = fs.readdirSync(tmpDir).filter((f) => !f.endsWith(".crdownload") && !f.endsWith(".tmp"));
        if (files.length > 0) {
          srcFile = path.join(tmpDir, files[0]);
        }
      }
      if (!srcFile || !fs.existsSync(srcFile)) {
        throw new Error("Download completed event fired but no file was found on disk");
      }

      const finalName = explicitFilename || done.filename || path.basename(srcFile);
      const targetPath = resolveDownloadTargetPath(savePath, defaultDir, finalName);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.copyFileSync(srcFile, targetPath);
      const stat = fs.statSync(targetPath);

      return {
        url,
        finalUrl,
        status: 200,
        contentType: "application/octet-stream",
        filename: path.basename(targetPath),
        savedPath: targetPath,
        sizeBytes: stat.size,
        method: "cdp-download",
      };
    } finally {
      offBrowser?.();
      offPage?.();
      try {
        await conn.send("Browser.setDownloadBehavior", { behavior: "default" });
      } catch {
        // ignore
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  async getConsole(opts: { tabId?: string; limit?: number } = {}): Promise<{ tabId: string; entries: ConsoleEntry[] }> {
    const session = await this.getSession(opts.tabId);
    const limit = opts.limit ?? 50;
    return {
      tabId: session.targetId,
      entries: session.consoleBuffer.slice(-limit),
    };
  }

  async getNetwork(opts: { tabId?: string; limit?: number } = {}): Promise<{ tabId: string; entries: NetworkEntry[] }> {
    const session = await this.getSession(opts.tabId);
    const limit = opts.limit ?? 50;
    return {
      tabId: session.targetId,
      entries: session.networkBuffer.slice(-limit),
    };
  }

  async getCookies(opts: { tabId?: string; urls?: string[] } = {}): Promise<{ tabId: string; cookies: unknown[] }> {
    const session = await this.getSession(opts.tabId);
    const params: Record<string, unknown> = {};
    if (opts.urls && opts.urls.length > 0) {
      params.urls = opts.urls;
    }
    const res = await session.send<{ cookies: unknown[] }>("Network.getCookies", params);
    return { tabId: session.targetId, cookies: res.cookies ?? [] };
  }

  private async evalExpression<T>(
    session: TabSession,
    expression: string,
    timeoutMs: number = 30000
  ): Promise<T> {
    const res = await session.send<{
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
    if (this.browserConn) {
      this.browserConn.close();
      this.browserConn = null;
    }
    this.cachedVersion = null;
  }
}

function resolveDownloadTargetPath(
  savePath: string | undefined,
  defaultDir: string,
  inferredName: string
): string {
  if (savePath) {
    const resolved = path.resolve(savePath);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      return path.join(resolved, inferredName);
    }
    return resolved;
  }
  fs.mkdirSync(defaultDir, { recursive: true });
  return path.join(defaultDir, inferredName);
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

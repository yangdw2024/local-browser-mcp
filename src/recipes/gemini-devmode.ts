import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

export interface DevModeConnectOptions {
  mcpUrl: string;
  passcode: string;
  appName?: string;
  cdpWsUrl?: string;
  timeoutMs?: number;
}

export interface DevModeConnectResult {
  ok: boolean;
  appName: string;
  mcpUrl: string;
  devModeTabId?: string;
  steps: string[];
  error?: string;
  needsManualStep?: string;
}

interface CdpTargetInfo {
  targetId: string;
  type: string;
  title: string;
  url: string;
  browserContextId?: string;
}

class RawCdpClient {
  private ws: WebSocket;
  private seq = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || "CDP error"));
          else p.resolve(msg.result);
        }
      } catch {
        // ignore malformed frames
      }
    });
  }

  static async connect(wsUrl: string, timeoutMs = 8000): Promise<RawCdpClient> {
    return await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error(`Timed out connecting to Chrome CDP WebSocket (${wsUrl})`));
      }, timeoutMs);
      ws.once("open", () => {
        clearTimeout(timer);
        resolve(new RawCdpClient(ws));
      });
      ws.once("error", (err) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = this.seq++;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP call timed out: ${method}`));
        }
      }, 15000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      const msg: Record<string, unknown> = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      this.ws.send(JSON.stringify(msg));
    });
  }

  async evalVal<T = any>(sessionId: string, expression: string): Promise<T> {
    const res = await this.send<{ result?: { value?: T }; exceptionDetails?: { text?: string } }>(
      "Runtime.evaluate",
      { expression, returnByValue: true, awaitPromise: true },
      sessionId
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || "Runtime.evaluate exception");
    }
    return res.result?.value as T;
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

export function resolveChromeDevToolsWsUrl(explicitWsUrl?: string): string | null {
  if (explicitWsUrl && explicitWsUrl.startsWith("ws://")) return explicitWsUrl;
  const candidates: string[] = [];
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    candidates.push(
      path.join(local, "Google", "Chrome", "User Data", "DevToolsActivePort"),
      path.join(local, "Microsoft", "Edge", "User Data", "DevToolsActivePort"),
      path.join(local, "BraveSoftware", "Brave-Browser", "User Data", "DevToolsActivePort")
    );
  } else if (process.platform === "darwin") {
    const appSup = path.join(os.homedir(), "Library", "Application Support");
    candidates.push(
      path.join(appSup, "Google", "Chrome", "DevToolsActivePort"),
      path.join(appSup, "Microsoft Edge", "DevToolsActivePort")
    );
  } else {
    const cfg = path.join(os.homedir(), ".config");
    candidates.push(
      path.join(cfg, "google-chrome", "DevToolsActivePort"),
      path.join(cfg, "chromium", "DevToolsActivePort"),
      path.join(cfg, "microsoft-edge", "DevToolsActivePort")
    );
  }
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
      if (lines.length >= 2 && /^\d+$/.test(lines[0].trim()) && lines[1].trim().startsWith("/")) {
        return `ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`;
      }
    } catch {
      // try next
    }
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Deterministic one-click Gemini Developer Mode MCP connector.
 * Automates: English profile detection -> Create new -> MCP URL entry -> Trust consent ->
 * Google Account Linking OOPiF iframe -> Local OAuth Passcode approval -> Duplicate-name-safe Save.
 */
export async function connectGeminiDevMode(opts: DevModeConnectOptions): Promise<DevModeConnectResult> {
  const steps: string[] = [];
  const mcpUrl = opts.mcpUrl.trim();
  const passcode = opts.passcode.trim();
  const desiredAppName = (opts.appName || "").trim();
  const timeoutMs = Math.min(Math.max(15000, opts.timeoutMs ?? 60000), 120000);
  const deadline = Date.now() + timeoutMs;

  if (!mcpUrl.startsWith("https://")) {
    return { ok: false, appName: desiredAppName, mcpUrl, steps, error: "MCP URL must start with https://" };
  }

  let wsUrl = resolveChromeDevToolsWsUrl(opts.cdpWsUrl);
  if (!wsUrl) {
    // Fallback: try HTTP CDP 127.0.0.1:9222
    try {
      const resp = await fetch("http://127.0.0.1:9222/json/version", { signal: AbortSignal.timeout(1500) });
      if (resp.ok) {
        const ver = (await resp.json()) as { webSocketDebuggerUrl?: string };
        if (ver.webSocketDebuggerUrl) wsUrl = ver.webSocketDebuggerUrl;
      }
    } catch {
      // ignore
    }
  }
  if (!wsUrl) {
    return {
      ok: false,
      appName: desiredAppName,
      mcpUrl,
      steps,
      error: "No reachable local Chrome/Edge CDP WebSocket found. Open Chrome with remote debugging enabled.",
    };
  }

  const cdp = await RawCdpClient.connect(wsUrl, 8000);
  steps.push(`connected_cdp:${wsUrl.split("/devtools")[0]}`);

  try {
    // 1. Discover an English-language Gemini browserContextId (required for /devmode)
    const { targetInfos } = await cdp.send<{ targetInfos: CdpTargetInfo[] }>("Target.getTargets");
    const geminiPages = (targetInfos || []).filter((t) => t.type === "page" && t.url.includes("gemini.google.com"));

    let englishCtx: string | undefined;
    for (const t of geminiPages) {
      try {
        const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
          targetId: t.targetId,
          flatten: true,
        });
        const info = await cdp.evalVal<{ lang: string; isDevMode: boolean }>(
          sessionId,
          `({ lang: (document.documentElement.lang || '').toLowerCase(), isDevMode: location.pathname.includes('devmode') })`
        );
        if (info.isDevMode || info.lang.startsWith("en")) {
          englishCtx = t.browserContextId;
          steps.push(`matched_english_profile:${info.lang || "en"}`);
          break;
        }
      } catch {
        // skip unreachable tab
      }
    }

    // 2. Open fresh https://gemini.google.com/devmode tab in the English profile
    const createParams: Record<string, unknown> = { url: "https://gemini.google.com/devmode" };
    if (englishCtx) createParams.browserContextId = englishCtx;
    const { targetId: devTabId } = await cdp.send<{ targetId: string }>("Target.createTarget", createParams);
    const { sessionId: sid } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: devTabId,
      flatten: true,
    });
    await cdp.send("Page.bringToFront", {}, sid).catch(() => {});

    // 3. Wait for DevMode to hydrate; verify not redirected back to /app (non-English account)
    let createClicked = false;
    while (Date.now() < deadline) {
      await sleep(400);
      const st = await cdp.evalVal<{ path: string; clicked: boolean }>(
        sid,
        `(() => {
          const p = location.pathname;
          if (!p.includes('devmode') && document.querySelector('.ql-editor')) {
            return { path: p, clicked: false };
          }
          const createBtn = [...document.querySelectorAll('button')].find(b => /^create new$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
          if (createBtn) {
            createBtn.click();
            return { path: p, clicked: true };
          }
          const chooseBtn = [...document.querySelectorAll('button')].find(b => /choose an app/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
          if (chooseBtn && !document.querySelector('#mcp-url-input')) {
            chooseBtn.click();
          }
          return { path: p, clicked: false };
        })()`
      );
      if (st.clicked) {
        createClicked = true;
        steps.push("clicked_create_new");
        break;
      }
      if (!st.path.includes("devmode") && st.path.includes("/app")) {
        return {
          ok: false,
          appName: desiredAppName,
          mcpUrl,
          devModeTabId: devTabId,
          steps,
          error:
            "Gemini redirected /devmode back to /app. Ensure your Chrome Gemini account language is set to English (United States).",
        };
      }
    }

    if (!createClicked) {
      return {
        ok: false,
        appName: desiredAppName,
        mcpUrl,
        devModeTabId: devTabId,
        steps,
        error: "Could not find 'Create new' button in Gemini Developer Mode within timeout.",
      };
    }

    // 4. Fill #mcp-url-input reliably via CDP Input.insertText and verify exact match
    let urlEntered = false;
    while (Date.now() < deadline) {
      await sleep(300);
      const focused = await cdp.evalVal<boolean>(
        sid,
        `(() => {
          const inp = document.querySelector('#mcp-url-input');
          if (!inp || inp.getBoundingClientRect().width < 50) return false;
          inp.focus();
          inp.select?.();
          return true;
        })()`
      );
      if (focused) {
        await cdp.send("Input.insertText", { text: mcpUrl }, sid);
        await sleep(300);
        const val = await cdp.evalVal<string>(sid, `document.querySelector('#mcp-url-input')?.value || ''`);
        if (val.trim() === mcpUrl) {
          urlEntered = true;
          steps.push("filled_mcp_url_exact");
          break;
        }
      }
    }

    if (!urlEntered) {
      return {
        ok: false,
        appName: desiredAppName,
        mcpUrl,
        devModeTabId: devTabId,
        steps,
        error: "Failed to fill exact MCP URL into #mcp-url-input.",
      };
    }

    // Click Next
    const nextOk = await cdp.evalVal<boolean>(
      sid,
      `(() => {
        const next = [...document.querySelectorAll('button')].find(b => /^next$/i.test((b.textContent || '').trim()) && !b.disabled);
        if (!next) return false;
        next.click();
        return true;
      })()`
    );
    if (!nextOk) {
      return { ok: false, appName: desiredAppName, mcpUrl, devModeTabId: devTabId, steps, error: "'Next' button remained disabled." };
    }
    steps.push("clicked_next");

    // 5. Check trust checkbox ONCE (never double-toggle mat-checkbox) and click Connect
    let connectClicked = false;
    while (Date.now() < deadline) {
      await sleep(350);
      const res = await cdp.evalVal<{ errText: string; clicked: boolean }>(
        sid,
        `(() => {
          const errEl = document.querySelector('.error-message, [role="alert"], .mat-mdc-form-field-error');
          const errText = errEl ? (errEl.textContent || '').trim() : '';
          const cb = document.querySelector('input[type="checkbox"]');
          const conn = [...document.querySelectorAll('button')].find(b => /^connect$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
          if (!conn) return { errText, clicked: false };
          if (cb && !cb.checked) {
            cb.scrollIntoView({ block: 'center' });
            cb.click();
          }
          if (!conn.disabled) {
            conn.click();
            return { errText: '', clicked: true };
          }
          return { errText, clicked: false };
        })()`
      );
      if (res.clicked) {
        connectClicked = true;
        steps.push("clicked_trust_connect");
        break;
      }
      if (res.errText && /trouble connecting/i.test(res.errText)) {
        return {
          ok: false,
          appName: desiredAppName,
          mcpUrl,
          devModeTabId: devTabId,
          steps,
          error: `Gemini server probe failed: ${res.errText}`,
        };
      }
    }

    if (!connectClicked) {
      return { ok: false, appName: desiredAppName, mcpUrl, devModeTabId: devTabId, steps, error: "Timed out waiting for Connect dialog." };
    }

    // 6. Drive OOPiF Account Linking iframe + Local OAuth Passcode page + Save custom app dialog
    let approvedOAuth = false;
    let agreedLinking = false;
    let finalAppName = desiredAppName || "Local Agent Bridge";

    while (Date.now() < deadline) {
      await sleep(600);
      const { targetInfos: liveTargets } = await cdp.send<{ targetInfos: CdpTargetInfo[] }>("Target.getTargets");

      // 6a. Google Account Linking OOPiF iframe (myaccount.google.com/u/0/accountlinking/...)
      if (!agreedLinking) {
        const linkFrame = (liveTargets || []).find(
          (t) => t.url.includes("myaccount.google.com") && t.url.includes("accountlinking")
        );
        if (linkFrame) {
          try {
            const { sessionId: frameSid } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
              targetId: linkFrame.targetId,
              flatten: true,
            });
            const clickedAgree = await cdp.evalVal<boolean>(
              frameSid,
              `(() => {
                window.scrollTo(0, document.body.scrollHeight);
                const btn = [...document.querySelectorAll('button, [role="button"]')].find(
                  b => /agree and continue|continue|同意并继续/i.test((b.textContent || '').trim()) && !b.disabled
                );
                if (btn) {
                  btn.scrollIntoView({ block: 'center' });
                  btn.click();
                  return true;
                }
                return false;
              })()`
            );
            if (clickedAgree) {
              agreedLinking = true;
              steps.push("clicked_google_account_linking_agree");
            }
          } catch {
            // iframe may still be loading
          }
        }
      }

      // 6b. Local Gateway OAuth Consent page (/oauth/authorize with #passcode & button.approve)
      if (!approvedOAuth && passcode) {
        const authTarget = (liveTargets || []).find((t) => t.url.includes("/oauth/authorize"));
        if (authTarget) {
          try {
            const { sessionId: authSid } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
              targetId: authTarget.targetId,
              flatten: true,
            });
            const approved = await cdp.evalVal<boolean>(
              authSid,
              `(() => {
                const inp = document.querySelector('#passcode, input[name="passcode"]');
                const btn = document.querySelector('button.approve, button[type="submit"]');
                if (!inp || !btn) return false;
                inp.value = ${JSON.stringify(passcode)};
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                btn.click();
                return true;
              })()`
            );
            if (approved) {
              approvedOAuth = true;
              steps.push("approved_local_oauth_passcode");
            }
          } catch {
            // wait for navigation
          }
        }
      }

      // 6c. Check if "Save your custom app" modal appeared back on devmode tab
      try {
        const saveState = await cdp.evalVal<{
          hasSaveModal: boolean;
          dupError: boolean;
          currentName: string;
          connDisabled: boolean;
          alreadyConnected: boolean;
        }>(
          sid,
          `(() => {
            const text = document.body.innerText || '';
            const hasSaveModal = /save your custom app/i.test(text);
            const dupError = /already connected/i.test(text);
            const inp = hasSaveModal ? [...document.querySelectorAll('input')].find(el => el.getBoundingClientRect().width > 80) : null;
            const conn = hasSaveModal ? [...document.querySelectorAll('button')].find(b => /^connect$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0) : null;
            const alreadyConnected = /account linked/i.test(text) && !hasSaveModal;
            return {
              hasSaveModal,
              dupError,
              currentName: inp ? inp.value : '',
              connDisabled: conn ? conn.disabled : true,
              alreadyConnected,
            };
          })()`
        );

        if (saveState.alreadyConnected) {
          steps.push("account_linked_verified");
          return { ok: true, appName: finalAppName, mcpUrl, devModeTabId: devTabId, steps };
        }

        if (saveState.hasSaveModal) {
          if (desiredAppName && saveState.currentName !== desiredAppName) {
            await cdp.evalVal(
              sid,
              `(() => {
                const inp = [...document.querySelectorAll('input')].find(el => el.getBoundingClientRect().width > 80);
                if (inp) { inp.focus(); inp.select(); }
              })()`
            );
            await cdp.send("Input.insertText", { text: desiredAppName }, sid);
            finalAppName = desiredAppName;
            steps.push(`renamed_app:${desiredAppName}`);
            await sleep(400);
            continue;
          }
          if (saveState.dupError || saveState.connDisabled) {
            const suffix = Math.floor(100 + Math.random() * 900);
            const nextName = `${(desiredAppName || "Local Agent Bridge").replace(/\s+\d+$/, "")} ${suffix}`;
            await cdp.evalVal(
              sid,
              `(() => {
                const inp = [...document.querySelectorAll('input')].find(el => el.getBoundingClientRect().width > 80);
                if (inp) { inp.focus(); inp.select(); }
              })()`
            );
            await cdp.send("Input.insertText", { text: nextName }, sid);
            finalAppName = nextName;
            steps.push(`auto_resolved_duplicate_name:${nextName}`);
            await sleep(500);
            continue;
          }
          const saved = await cdp.evalVal<boolean>(
            sid,
            `(() => {
              const conn = [...document.querySelectorAll('button')].find(b => /^connect$/i.test((b.textContent || '').trim()) && !b.disabled);
              if (conn) { conn.click(); return true; }
              return false;
            })()`
          );
          if (saved) {
            steps.push(`saved_custom_app:${finalAppName}`);
            await sleep(2000);
            return { ok: true, appName: finalAppName, mcpUrl, devModeTabId: devTabId, steps };
          }
        }
      } catch {
        // tab might be mid-redirect
      }
    }

    return {
      ok: false,
      appName: finalAppName,
      mcpUrl,
      devModeTabId: devTabId,
      steps,
      needsManualStep: "Timed out waiting for final Save/Connect confirmation. Check the open Chrome DevMode tab.",
    };
  } finally {
    cdp.close();
  }
}

import type { LocalBrowserManager } from "../cdp-client.js";
import { sanitizeUntrustedWebText } from "../security.js";

export interface GeminiAskOptions {
  prompt: string;
  /** Reuse an existing Gemini tab id, or omit to open/reuse automatically */
  tabId?: string;
  /** Start a fresh chat in a new tab (default: true when tabId is omitted) */
  newChat?: boolean;
  /** Close the temporary tab after extracting the answer (default: false) */
  closeTab?: boolean;
  /** Max time to wait for generation to complete in ms (default: 90000) */
  timeoutMs?: number;
  /** Wrap response in <<<UNTRUSTED_WEB_CONTENT>>> markers (default: true for LLM callers, false for direct CLI scripts) */
  wrapUntrusted?: boolean;
}

export interface GeminiAskResult {
  tabId: string;
  url: string;
  title: string;
  response: string;
  elapsedMs: number;
  timedOut: boolean;
  injectionWarnings: string[];
  removedHiddenChars: number;
}

const COMPOSER_SELECTOR =
  '.ql-editor[role="textbox"], div[contenteditable="true"][role="textbox"], rich-textarea div[contenteditable="true"]';

/**
 * Deterministic 1-call Gemini Web recipe.
 * Replaces the 6-step LLM DOM loop (tabs -> navigate -> snapshot -> type -> press -> sleep -> extract)
 * with a single atomic CDP workflow: 0 DOM snapshot tokens, event/stability-based completion detection.
 */
export async function askGeminiWeb(
  manager: LocalBrowserManager,
  opts: GeminiAskOptions
): Promise<GeminiAskResult> {
  const prompt = opts.prompt.trim();
  if (!prompt) {
    throw new Error("Prompt must not be empty.");
  }

  const start = Date.now();
  const timeoutMs = Math.min(Math.max(5000, opts.timeoutMs ?? 90000), 300000);
  let targetTabId = opts.tabId;
  let openedNewTab = false;

  if (!targetTabId) {
    const newChat = opts.newChat !== false;
    if (!newChat) {
      const tabs = await manager.listTabs();
      const existing = tabs.find(
        (t) => !t.blocked_by_policy && t.url.startsWith("https://gemini.google.com/app")
      );
      if (existing) {
        targetTabId = existing.id;
      }
    }
    if (!targetTabId) {
      const nav = await manager.navigate("https://gemini.google.com/app", {
        newTab: true,
        waitUntil: "domcontentloaded",
        timeoutMs: 30000,
      });
      targetTabId = nav.tabId;
      openedNewTab = true;
    }
  }

  // 1. Wait deterministically for Gemini composer textbox to appear & hydrate
  const readyDeadline = Date.now() + 20000;
  let composerReady = false;
  while (Date.now() < readyDeadline) {
    const probe = await manager.evalRecipeExpression<{ ready: boolean }>({
      tabId: targetTabId,
      expectedHostSuffix: "gemini.google.com",
      expression: `(() => {
        const box = document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)});
        const rect = box ? box.getBoundingClientRect() : null;
        return { ready: !!(rect && rect.width > 50 && rect.height > 10) };
      })()`,
    });
    if (probe.value.ready) {
      composerReady = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  if (!composerReady) {
    throw new Error(
      "Gemini web composer did not become ready within 20s. Ensure you are logged into https://gemini.google.com/app in the connected browser."
    );
  }

  // Allow Angular/Quill event handlers to settle on freshly opened tabs
  if (openedNewTab) {
    await new Promise((r) => setTimeout(r, 600));
  }

  // 2. Capture pre-send response count
  const before = await manager.evalRecipeExpression<{ responseCount: number }>({
    tabId: targetTabId,
    expectedHostSuffix: "gemini.google.com",
    expression: `({ responseCount: document.querySelectorAll('model-response').length })`,
  });
  const prevCount = before.value.responseCount;

  // 3. Activate tab, focus composer, insert prompt, verify text landed, and submit
  await manager.activateTab(targetTabId).catch(() => {});
  await manager.type({
    tabId: targetTabId,
    selector: COMPOSER_SELECTOR,
    text: prompt,
    confirmWrite: true,
  });
  await new Promise((r) => setTimeout(r, 200));

  // Verify text landed in the editor; fallback to direct DOM insertText if hydration cleared focus
  const verified = await manager.evalRecipeExpression<boolean>({
    tabId: targetTabId,
    expectedHostSuffix: "gemini.google.com",
    expression: `(() => {
      const box = document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)});
      if (!box) return false;
      if ((box.innerText || '').trim().length > 0) return true;
      box.focus();
      document.execCommand('insertText', false, ${JSON.stringify(prompt)});
      box.dispatchEvent(new InputEvent('input', { bubbles: true, data: ${JSON.stringify(prompt)} }));
      return (box.innerText || '').trim().length > 0;
    })()`,
  });
  if (!verified.value) {
    throw new Error("Failed to insert prompt text into Gemini composer.");
  }

  // Wait briefly for the Send button to become enabled, then click it (excluding "Send feedback"!)
  let clickedSend = false;
  const sendDeadline = Date.now() + 2500;
  while (Date.now() < sendDeadline) {
    const attempt = await manager.evalRecipeExpression<boolean>({
      tabId: targetTabId,
      expectedHostSuffix: "gemini.google.com",
      expression: `(() => {
        const candidates = [
          ...document.querySelectorAll(
            'button.send-button, button[data-test-id="send-button"], button[aria-label="发送"], button[aria-label="Send message"], button[aria-label*="发送"], button[aria-label*="Send"]'
          ),
        ];
        const btn = candidates.find((el) => {
          const aria = (el.getAttribute('aria-label') || el.textContent || '').trim();
          if (/feedback|反馈/i.test(aria)) return false;
          const r = el.getBoundingClientRect();
          return !el.disabled && el.getAttribute('aria-disabled') !== 'true' && r.width > 0 && r.height > 0;
        });
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      })()`,
    });
    if (attempt.value) {
      clickedSend = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  // Verify the prompt actually submitted (composer cleared); fallback to Enter if still populated
  await new Promise((r) => setTimeout(r, 350));
  const stillHasText = await manager.evalRecipeExpression<boolean>({
    tabId: targetTabId,
    expectedHostSuffix: "gemini.google.com",
    expression: `(() => {
      const box = document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)});
      if (!box) return false;
      const text = (box.innerText || '').trim();
      if (text.length > 0) {
        box.focus();
        return true;
      }
      return false;
    })()`,
  });

  if (!clickedSend || stillHasText.value) {
    await manager.press({
      tabId: targetTabId,
      key: "Enter",
      confirmWrite: true,
    });
  }

  // 4. Deterministic completion loop: wait for new model-response + stop button gone + text stabilized
  const deadline = Date.now() + timeoutMs;
  let lastText = "";
  let stablePolls = 0;
  let forceStablePolls = 0;
  let finalUrl = "https://gemini.google.com/app";
  let finalTitle = "Google Gemini";
  let timedOut = true;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 450));
    const snap = await manager.evalRecipeExpression<{
      url: string;
      title: string;
      responseCount: number;
      isGenerating: boolean;
      hasCompletedActions: boolean;
      latestText: string;
    }>({
      tabId: targetTabId,
      expectedHostSuffix: "gemini.google.com",
      expression: `(() => {
        const responses = document.querySelectorAll('model-response');
        const stopBtn = document.querySelector(
          'button[aria-label*="停止"], button[aria-label*="Stop"], button.send-button.stop, .stop-icon'
        );
        const isGenerating = !!(stopBtn && stopBtn.getBoundingClientRect().width > 0);
        let latestText = '';
        let hasCompletedActions = false;
        if (responses.length > 0) {
          const last = responses[responses.length - 1];
          const contentEl = last.querySelector('message-content') || last;
          latestText = (contentEl.innerText || contentEl.textContent || '').trim();
          const actionBtn = last.querySelector(
            'message-actions button, button[aria-label*="复制"], button[aria-label*="Copy"], button[data-test-id="copy-button"]'
          );
          hasCompletedActions = !!(actionBtn && actionBtn.getBoundingClientRect().width > 0);
        }
        return {
          url: location.href,
          title: document.title,
          responseCount: responses.length,
          isGenerating,
          hasCompletedActions,
          latestText
        };
      })()`,
    });

    finalUrl = snap.value.url;
    finalTitle = snap.value.title;
    const text = cleanGeminiChrome(snap.value.latestText);

    if (snap.value.responseCount > prevCount && text.length > 0) {
      if (text === lastText) {
        forceStablePolls += 1;
        if (snap.value.hasCompletedActions && !snap.value.isGenerating) {
          stablePolls += 1;
          if (stablePolls >= 2) {
            timedOut = false;
            break;
          }
        } else if (!snap.value.isGenerating && forceStablePolls >= 8) {
          timedOut = false;
          break;
        } else if (forceStablePolls >= 14) {
          timedOut = false;
          break;
        }
      } else {
        lastText = text;
        stablePolls = 0;
        forceStablePolls = 0;
      }
    }
  }

  if (opts.closeTab && openedNewTab && targetTabId) {
    await manager.closeTab(targetTabId).catch(() => {});
  }

  const sanitized = sanitizeUntrustedWebText(lastText, finalUrl, 60000);
  return {
    tabId: targetTabId,
    url: finalUrl,
    title: finalTitle,
    response: opts.wrapUntrusted === false ? sanitized.sanitizedText : sanitized.wrappedText,
    elapsedMs: Date.now() - start,
    timedOut,
    injectionWarnings: sanitized.injectionWarnings,
    removedHiddenChars: sanitized.removedHiddenChars,
  };
}

export function cleanGeminiChrome(raw: string): string {
  return raw
    .replace(/^(?:Gemini\s*说|Gemini\s*said)\s*\n+/i, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

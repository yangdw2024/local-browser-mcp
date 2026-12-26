// Chrome & Edge Manifest V3 Service Worker for Local Browser & Agent Bridge

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

// Ensure clicking the toolbar button always opens the side panel (Chrome + Edge compatibility)
if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab ?? null;
}

function originOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

function isPermissionError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return /permission|access to the (respective )?host|cannot access contents/i.test(msg);
}

async function pingContentScript(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: "LBM_PING" });
  } catch {
    return null;
  }
}

async function injectContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["site-adapters.js", "content.js"],
  });
  return await chrome.tabs.sendMessage(tabId, { type: "LBM_PING" });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "LBM_TAB_COMMAND") {
    (async () => {
      try {
        const tab = message.tabId ? await chrome.tabs.get(message.tabId) : await getActiveTab();
        if (!tab?.id) {
          sendResponse({ ok: false, code: "NO_TAB", error: "No active browser tab found." });
          return;
        }
        const url = tab.url || "";
        if (/^(chrome|edge|about|devtools|chrome-extension|extension):/i.test(url)) {
          sendResponse({
            ok: false,
            code: "INTERNAL_PAGE",
            error: `Cannot attach to browser internal page (${url.split(":")[0]}://). Open a Web AI tab first.`,
          });
          return;
        }

        const payload = message.payload || {};
        const origin = originOf(url);
        // Only inject on explicit user actions (or when the caller asks); never on 2s status polls.
        const injectIfMissing = message.injectIfMissing === true || payload.type === "LBM_INJECT_TEXT";

        let ping = await pingContentScript(tab.id);
        if (!ping && injectIfMissing) {
          try {
            ping = await injectContentScript(tab.id);
          } catch (err) {
            if (isPermissionError(err)) {
              sendResponse({
                ok: false,
                code: "HOST_PERMISSION_REQUIRED",
                origin,
                error: `Extension has no host permission for ${origin || url}. Grant access in the side panel and retry.`,
              });
              return;
            }
            throw err;
          }
        }
        if (!ping) {
          sendResponse({
            ok: false,
            code: "NOT_ATTACHED",
            origin,
            error: "Bridge script is not running on this page yet. Click “连接当前页” (attach) to inject it.",
          });
          return;
        }

        const reply = await chrome.tabs.sendMessage(tab.id, payload);
        sendResponse({ ok: true, tab: { id: tab.id, url: tab.url, title: tab.title }, data: reply });
      } catch (err) {
        sendResponse({ ok: false, code: "TAB_COMMAND_FAILED", error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  return false;
});

// Content Script for Local Browser & Agent Bridge (Chrome & Edge)
(function initLbmContentScript() {
  if (window.__LBM_CONTENT_INITIALIZED__) return;
  window.__LBM_CONTENT_INITIALIZED__ = true;

  const adapters = window.__LBM_SITE_ADAPTERS__;
  if (!adapters) return;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") return false;

    if (msg.type === "LBM_PING") {
      const site = adapters.detectSite();
      const scan = adapters.extractLatestToolCalls();
      sendResponse({
        ok: true,
        site: site.id,
        siteName: site.name,
        url: location.href,
        hasInput: scan.hasInput ?? true,
        generating: scan.generating,
        conversationKey: scan.conversationKey,
        done: scan.done ?? false,
      });
      return false;
    }

    if (msg.type === "LBM_INJECT_TEXT") {
      (async () => {
        const res = await adapters.injectText(String(msg.text ?? ""), Boolean(msg.autoSend));
        sendResponse(res);
      })();
      return true;
    }

    if (msg.type === "LBM_SCAN_TOOLS") {
      const scan = adapters.extractLatestToolCalls();
      sendResponse(scan);
      return false;
    }

    return false;
  });

  // Lightweight debounced MutationObserver notifying open Side Panel when new tool calls finish rendering
  let timer = null;
  let lastDigest = "";
  const observer = new MutationObserver(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const scan = adapters.extractLatestToolCalls();
        if (!scan.generating && scan.calls.length > 0) {
          const digest = scan.calls.map((c) => c.id).join(",");
          if (digest !== lastDigest) {
            lastDigest = digest;
            chrome.runtime.sendMessage({ type: "LBM_TOOL_CALLS_DETECTED", scan }).catch(() => {});
          }
        }
      } catch {
        // Ignore transient DOM errors
      }
    }, 650);
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
})();

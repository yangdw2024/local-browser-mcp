// Site Adapters for Universal Web AI Bridge (Chrome & Edge)
(function initLbmSiteAdapters() {
  if (window.__LBM_SITE_ADAPTERS__) return;

  const SITES = [
    {
      id: "deepseek",
      name: "DeepSeek",
      hosts: ["chat.deepseek.com"],
      inputSelectors: [
        "textarea#chat-input",
        "textarea[placeholder*='DeepSeek']",
        "textarea",
      ],
      sendSelectors: [
        "div[role='button'][aria-disabled='false']:has(svg)",
        "button[type='submit']:not([disabled])",
        "button[aria-label*='Send']:not([disabled])",
        "button[aria-label*='发送']:not([disabled])",
      ],
      messageSelectors: [
        ".ds-markdown",
        "[class*='markdown']",
        "[data-testid*='assistant']",
      ],
      generatingSelectors: [
        "button[aria-label*='Stop']",
        "button[aria-label*='停止']",
        "div[role='button']:has(svg rect)",
      ],
    },
    {
      id: "doubao",
      name: "豆包 (Doubao)",
      hosts: ["www.doubao.com", "doubao.com"],
      inputSelectors: [
        "[data-testid='chat_input_input'] [contenteditable='true']",
        "div.tiptap.ProseMirror[contenteditable='true']",
        "[contenteditable='true'][role='textbox']",
        "div[contenteditable='true']",
        "textarea[placeholder*='发消息']",
        "textarea",
      ],
      sendSelectors: [
        "button[data-testid='chat_input_send_button']:not([disabled])",
        "button[id='flow-end-msg-send']:not([disabled])",
        "button[aria-label*='发送']:not([disabled])",
        "[data-testid='chat_input_send_button']",
      ],
      messageSelectors: [
        "[data-testid='receive_message'] [class*='markdown']",
        "[data-testid='receive_message']",
        "[class*='flow-markdown']",
        "[class*='markdown']",
      ],
      generatingSelectors: [
        "button[data-testid='chat_input_local_break_button']",
        "button[aria-label*='停止']",
      ],
    },
    {
      id: "kimi",
      name: "Kimi",
      hosts: ["kimi.com", "www.kimi.com", "kimi.moonshot.cn"],
      inputSelectors: [
        "div.chat-input-editor[contenteditable='true']",
        "[contenteditable='true'][data-lexical-editor='true']",
        "[contenteditable='true']",
        "textarea",
      ],
      sendSelectors: [
        "div.send-button:not(.disabled)",
        "button[aria-label*='发送']:not([disabled])",
        "button[aria-label*='Send']:not([disabled])",
      ],
      messageSelectors: [
        ".markdown-container",
        "[class*='segment-content']",
        "[class*='markdown']",
      ],
      generatingSelectors: [
        "button[aria-label*='停止']",
        "div[class*='stop-button']",
      ],
    },
    {
      id: "tongyi",
      name: "通义 / Qwen",
      hosts: ["tongyi.aliyun.com", "www.qianwen.com", "chat.qwen.ai"],
      inputSelectors: [
        "textarea#chat-input",
        "textarea[placeholder*='千问']",
        "textarea[placeholder*='通义']",
        "textarea",
        "[contenteditable='true']",
      ],
      sendSelectors: [
        "button[type='submit']:not([disabled])",
        "button[aria-label*='发送']:not([disabled])",
        "button[aria-label*='Send']:not([disabled])",
        "[class*='operateBtn']:not([class*='disabled'])",
      ],
      messageSelectors: [
        "[class*='tongyi-markdown']",
        "[class*='markdown']",
        ".prose",
      ],
      generatingSelectors: [
        "button[aria-label*='停止']",
        "button[aria-label*='Stop']",
      ],
    },
    {
      id: "gemini",
      name: "Gemini",
      hosts: ["gemini.google.com"],
      inputSelectors: [
        "rich-textarea div.ql-editor[contenteditable='true']",
        "div.ql-editor[contenteditable='true']",
        "[role='textbox'][contenteditable='true']",
      ],
      sendSelectors: [
        "button.send-button:not([disabled])",
        "button[aria-label*='Send message']:not([disabled])",
        "button[aria-label*='发送']:not([disabled])",
      ],
      messageSelectors: [
        "model-response message-content",
        "model-response .markdown",
        "model-response",
      ],
      generatingSelectors: [
        "button[aria-label*='Stop response']",
        "button.stop-button",
      ],
    },
    {
      id: "chatgpt",
      name: "ChatGPT",
      hosts: ["chatgpt.com", "chat.openai.com"],
      inputSelectors: [
        "#prompt-textarea",
        "div[contenteditable='true'][id='prompt-textarea']",
        "textarea",
      ],
      sendSelectors: [
        "button[data-testid='send-button']:not([disabled])",
        "button[aria-label*='Send prompt']:not([disabled])",
      ],
      messageSelectors: [
        "[data-message-author-role='assistant'] .markdown",
        "[data-message-author-role='assistant']",
      ],
      generatingSelectors: [
        "button[data-testid='stop-button']",
        "button[aria-label*='Stop streaming']",
      ],
    },
    {
      id: "claude",
      name: "Claude",
      hosts: ["claude.ai"],
      inputSelectors: [
        "div.ProseMirror[contenteditable='true']",
        "[contenteditable='true']",
      ],
      sendSelectors: [
        "button[aria-label='Send message']:not([disabled])",
        "button[aria-label='Send Message']:not([disabled])",
      ],
      messageSelectors: [
        "[data-test-render-count] .font-claude-response",
        ".font-claude-message",
        ".prose",
      ],
      generatingSelectors: [
        "button[aria-label='Stop response']",
      ],
    },
    {
      id: "grok",
      name: "Grok",
      hosts: ["grok.com"],
      inputSelectors: [
        "textarea",
        "[contenteditable='true']",
      ],
      sendSelectors: [
        "button[type='submit']:not([disabled])",
        "button[aria-label*='Submit']:not([disabled])",
      ],
      messageSelectors: [
        ".response-content-markdown",
        ".prose",
        "[class*='markdown']",
      ],
      generatingSelectors: [
        "button[aria-label*='Stop']",
      ],
    },
    {
      id: "perplexity",
      name: "Perplexity",
      hosts: ["www.perplexity.ai", "perplexity.ai"],
      inputSelectors: [
        "textarea[placeholder*='Ask']",
        "textarea",
        "[contenteditable='true']",
      ],
      sendSelectors: [
        "button[aria-label='Submit']:not([disabled])",
        "button[type='submit']:not([disabled])",
      ],
      messageSelectors: [
        ".prose",
        "[class*='markdown']",
      ],
      generatingSelectors: [
        "button[aria-label*='Stop']",
      ],
    },
  ];

  const GENERIC_SITE = {
    id: "generic",
    name: "通用网页 AI 模式",
    hosts: [],
    inputSelectors: [
      "textarea:not([readonly]):not([disabled])",
      "div[contenteditable='true'][role='textbox']",
      "[contenteditable='true']",
    ],
    sendSelectors: [
      "button[type='submit']:not([disabled])",
      "button[aria-label*='Send']:not([disabled])",
      "button[aria-label*='发送']:not([disabled])",
    ],
    messageSelectors: [
      "[data-message-author-role='assistant']",
      ".markdown",
      ".prose",
      "article",
    ],
    generatingSelectors: [
      "button[aria-label*='Stop']",
      "button[aria-label*='停止']",
    ],
  };

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function queryFirstVisible(selectors) {
    for (const sel of selectors) {
      try {
        const list = document.querySelectorAll(sel);
        for (const el of list) {
          if (isVisible(el)) return el;
        }
      } catch {
        // Ignore unsupported selector syntax in older engines
      }
    }
    return null;
  }

  /**
   * Last-resort composer finder: the chat input is almost always an editable box
   * (textarea / contenteditable / role=textbox) near the bottom of the viewport.
   */
  function findFallbackComposer() {
    let nodes = [];
    try {
      nodes = [
        ...document.querySelectorAll(
          "textarea:not([readonly]):not([disabled]), [contenteditable='true'], [role='textbox']"
        ),
      ].filter(isVisible);
    } catch {
      return null;
    }
    if (nodes.length === 0) return null;
    const viewportH = window.innerHeight || 1;
    const score = (el) => {
      const rect = el.getBoundingClientRect();
      const bottomRatio = Math.min(Math.max((rect.top + rect.height) / viewportH, 0), 1.5);
      const area = Math.min(rect.width * rect.height, 500000);
      const editable = el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "INPUT" ? 1 : 0;
      // Prefer editable boxes, near the bottom, with a reasonable area (skips tiny icons/search boxes)
      const tooSmallPenalty = area < 1200 ? -500 : 0;
      return bottomRatio * 1000 + Math.min(area / 1000, 300) + editable * 150 + tooSmallPenalty;
    };
    return nodes.sort((a, b) => score(b) - score(a))[0] || null;
  }

  function isEditableComposer(el) {
    return Boolean(
      el &&
        (el.isContentEditable ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "INPUT" ||
          el.getAttribute("role") === "textbox")
    );
  }

  /**
   * Resolve the real editable composer. Some sites expose non-editable wrappers with
   * chat-input-like test ids, so a visible match alone is not enough.
   */
  function resolveComposer(site) {
    for (const sel of site.inputSelectors) {
      try {
        for (const el of document.querySelectorAll(sel)) {
          if (isVisible(el) && isEditableComposer(el)) return el;
        }
      } catch {
        // ignore unsupported selector
      }
    }
    return findFallbackComposer();
  }

  function pageLooksLikeLogin() {
    return isVisible(document.querySelector("input[type='password']")) ||
      /(^|\/)(login|signin|sign_in|sign-in|auth)(\/|$|\?)/i.test(location.pathname + location.search);
  }

  function detectSite() {
    const host = (location.hostname || "").toLowerCase();
    return SITES.find((s) => s.hosts.includes(host)) || GENERIC_SITE;
  }

  function setNativeInputValue(el, text) {
    const proto = el.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      setter.call(el, text);
    } else {
      el.value = text;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function setContentEditableText(el, text) {
    el.focus();
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    }

    const normalized = (s) => String(s || "").replace(/\s+/g, " ").trim();
    const expected = normalized(text);
    let method = "none";
    let inserted = false;
    try {
      inserted = document.execCommand("insertText", false, text);
      if (inserted) method = "execCommand";
    } catch {
      inserted = false;
    }
    if (!inserted || normalized(el.textContent).length < Math.min(expected.length, 24)) {
      try {
        const escaped = text
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/\n/g, "<br>");
        inserted = document.execCommand("insertHTML", false, escaped);
        if (inserted) method = "insertHTML";
      } catch {
        inserted = false;
      }
    }
    if (!inserted || normalized(el.textContent).length === 0) {
      // Last resort: DOM write. Many rich editors (ProseMirror/TipTap/Lexical) will NOT
      // register this in their internal state, so the send button may stay disabled.
      el.textContent = text;
      method = "dom";
    }
    el.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: text,
      })
    );
    return { method, textLength: normalized(el.textContent).length };
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function composerText(el) {
    if (!el) return "";
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") return String(el.value || "");
    return String(el.textContent || "");
  }

  function findSendControl(site, input) {
    const direct = queryFirstVisible(site.sendSelectors);
    if (direct) return direct;

    // Fallback: score buttons in the composer's container by label/testid and position.
    const container =
      input.closest("form") ||
      input.closest("[data-testid='chat_input']") ||
      input.parentElement?.parentElement?.parentElement ||
      document.body;
    let nodes = [];
    try {
      nodes = [...container.querySelectorAll("button, [role='button'], [data-testid]")].filter(isVisible);
    } catch {
      nodes = [];
    }
    const viewportH = window.innerHeight || 1;
    const scored = nodes
      .map((el) => {
        const label = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("data-testid") || ""} ${el.className || ""} ${el.textContent || ""}`.toLowerCase();
        const rect = el.getBoundingClientRect();
        let score = 0;
        if (/send|发送|submit/.test(label)) score += 100;
        if (/stop|停止|mic|语音|asr|上传|upload|attach/.test(label)) score -= 120;
        if (el.querySelector("svg")) score += 10;
        if (el.disabled || el.getAttribute("aria-disabled") === "true") score -= 60;
        score += ((rect.top + rect.height) / viewportH) * 8;
        return { el, score };
      })
      .sort((a, b) => b.score - a.score);
    return scored.length > 0 && scored[0].score > 20 ? scored[0].el : null;
  }

  function pressEnter(input) {
    input.focus();
    const init = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    input.dispatchEvent(new KeyboardEvent("keydown", init));
    input.dispatchEvent(new KeyboardEvent("keypress", init));
    input.dispatchEvent(new KeyboardEvent("keyup", init));
  }

  async function injectText(text, autoSend = false) {
    const site = detectSite();
    const input = resolveComposer(site);
    if (!input) {
      const login = pageLooksLikeLogin();
      return {
        ok: false,
        code: login ? "LOGIN_REQUIRED" : "NO_INPUT",
        site: site.id,
        siteName: site.name,
        error: login
          ? `${site.name}：页面看起来尚未登录，请先登录并打开一个对话页面。`
          : `${site.name}：未找到聊天输入框。请确认已打开对话页面并等待页面加载完成；若仍失败，可刷新页面后重试。`,
      };
    }

    input.focus();
    const composerInfo = {
      tag: input.tagName,
      editable: Boolean(input.isContentEditable),
      testid: input.getAttribute("data-testid"),
    };
    let editInfo = { method: "native", textLength: 0 };
    if (input.tagName === "TEXTAREA" || input.tagName === "INPUT") {
      setNativeInputValue(input, text);
      editInfo = { method: "native", textLength: text.length };
    } else {
      editInfo = setContentEditableText(input, text);
    }

    if (!autoSend) {
      return {
        ok: true,
        sent: false,
        site: site.id,
        siteName: site.name,
        editMethod: editInfo.method,
        composer: composerInfo,
      };
    }

    // The send button commonly appears only after the editor's internal state updates.
    let sendBtn = null;
    const sendDeadline = Date.now() + 2500;
    while (Date.now() < sendDeadline) {
      sendBtn = findSendControl(site, input);
      if (sendBtn) break;
      await sleep(150);
    }

    let method = "none";
    if (sendBtn) {
      sendBtn.click();
      method = "button";
    } else {
      pressEnter(input);
      method = "enter";
    }

    await sleep(500);
    const stillThere = composerText(input).trim().length > 0 && input.isConnected;
    if (stillThere) {
      // Retry once: full Enter sequence, then one more check.
      pressEnter(input);
      await sleep(400);
    }
    const cleared = !input.isConnected || composerText(input).trim().length === 0;
    return {
      ok: true,
      sent: cleared,
      method,
      site: site.id,
      siteName: site.name,
      editMethod: editInfo.method,
      composer: composerInfo,
      ...(cleared
        ? {}
        : {
            warning:
              editInfo.method === "dom"
                ? "文本已写入页面，但编辑器未识别（发送按钮可能不可用）。请点一下输入框，手动全选并重新输入，或改用其他站点。"
                : "文本已填入，但页面未响应发送。请手动按 Enter 或点击发送按钮。",
          }),
    };
  }

  function isGenerating() {
    const site = detectSite();
    return Boolean(queryFirstVisible(site.generatingSelectors));
  }

  function stripNonAssistantSections(rawText) {
    // Exclude our own injected protocol examples and local_tool_result blocks
    return rawText
      .replace(/<local_tool_result[\s\S]*?<\/local_tool_result>/gi, "")
      .replace(/\[Local Agent Bridge Protocol\][\s\S]*?\[End Protocol\]/gi, "");
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function parseAttrs(raw) {
    const attrs = {};
    const re = /([a-zA-Z0-9_.:-]+)\s*=\s*["']([^"']*)["']/g;
    let m;
    while ((m = re.exec(raw || "")) !== null) attrs[m[1].toLowerCase()] = m[2];
    return attrs;
  }

  function parseToolCallsFromText(text, messageKey) {
    const cleaned = stripNonAssistantSections(text);
    const calls = [];
    const seenInMsg = new Set();
    const occurrences = new Map();

    const makeId = (aiId, name, rawJson) => {
      const base = `${messageKey}:${aiId}:${name}:${rawJson}`;
      const occ = occurrences.get(base) || 0;
      occurrences.set(base, occ + 1);
      return `tc_${hashString(`${base}:${occ}`)}`;
    };

    // 1. XML style: <local_tool id="c1" name="local_read_file">{"path":"package.json"}</local_tool>
    const xmlRe = /<local_tool\b([^>]*)>([\s\S]*?)<\/local_tool>/gi;
    let m;
    while ((m = xmlRe.exec(cleaned)) !== null) {
      const attrs = parseAttrs(m[1]);
      const name = (attrs.name || "").trim();
      const aiId = (attrs.id || attrs.call_id || "").trim();
      const rawJson = m[2].trim();
      if (!name || rawJson.includes("<path_to_file>")) continue;
      let parsedArgs = {};
      let parseError = null;
      if (rawJson) {
        try {
          parsedArgs = JSON.parse(rawJson);
        } catch (err) {
          parseError = err instanceof Error ? err.message : "Invalid JSON";
        }
      }
      const id = makeId(aiId, name, rawJson);
      if (!seenInMsg.has(id)) {
        seenInMsg.add(id);
        calls.push({ id, aiId, name, arguments: parsedArgs, rawArgs: rawJson, parseError });
      }
    }

    // 2. Markdown fenced block fallback: ```local_tool\n{"name":"...","arguments":{...}}\n```
    const fenceRe = /```local_tool(?:\s+name=([a-zA-Z0-9_.-]+))?\s*\r?\n([\s\S]*?)```/gi;
    while ((m = fenceRe.exec(cleaned)) !== null) {
      const attrName = (m[1] || "").trim();
      const body = m[2].trim();
      if (!body) continue;
      try {
        const obj = JSON.parse(body);
        const name = attrName || String(obj.name || obj.tool || "").trim();
        const aiId = String(obj.id || obj.call_id || "").trim();
        const args = attrName ? obj : (obj.arguments && typeof obj.arguments === "object" ? obj.arguments : {});
        if (!name) continue;
        const rawJson = JSON.stringify(args);
        const id = makeId(aiId, name, rawJson);
        if (!seenInMsg.has(id)) {
          seenInMsg.add(id);
          calls.push({ id, aiId, name, arguments: args, rawArgs: rawJson, parseError: null });
        }
      } catch {
        // Incomplete or invalid JSON fence
      }
    }

    return calls;
  }

  function hasDoneMarker(text) {
    return /<local_tool_done\b[^>]*>/i.test(text || "");
  }

  function extractLatestToolCalls() {
    const site = detectSite();
    const generating = isGenerating();
    if (generating) {
      return { ok: true, generating: true, site: site.id, siteName: site.name, calls: [] };
    }

    const candidates = [];
    for (const sel of site.messageSelectors) {
      try {
        const nodes = [...document.querySelectorAll(sel)].filter(isVisible);
        if (nodes.length > 0) {
          candidates.push(...nodes);
          break;
        }
      } catch {
        // ignore selector error
      }
    }

    // Scan only the newest assistant messages; ids are content-hashed so re-renders never duplicate.
    const recentNodes = candidates.slice(-2);
    const calls = [];
    const seen = new Set();
    // The done marker only counts in the newest message, so an older finished turn can't block new work.
    const done = recentNodes.length > 0 && hasDoneMarker(recentNodes[recentNodes.length - 1].innerText || recentNodes[recentNodes.length - 1].textContent || "");
    for (const node of recentNodes) {
      const nodeText = node.innerText || node.textContent || "";
      if (!nodeText.includes("local_tool")) continue;
      for (const call of parseToolCallsFromText(nodeText, hashString(nodeText))) {
        if (seen.has(call.id)) continue;
        seen.add(call.id);
        calls.push(call);
      }
    }

    return {
      ok: true,
      generating: false,
      site: site.id,
      siteName: site.name,
      hasInput: Boolean(resolveComposer(site)),
      conversationKey: `${location.origin}${location.pathname}`,
      done,
      calls,
    };
  }

  window.__LBM_SITE_ADAPTERS__ = {
    detectSite,
    injectText,
    extractLatestToolCalls,
    isGenerating,
    parseToolCallsFromText,
    hasDoneMarker,
  };
})();

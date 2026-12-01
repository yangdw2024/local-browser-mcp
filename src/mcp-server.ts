import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { LocalBrowserManager } from "./cdp-client.js";
import type { ServerConfig } from "./types.js";

export const PACKAGE_VERSION = "0.5.0";

function okJson(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

export function createMcpServer(manager: LocalBrowserManager): McpServer {
  const server = new McpServer({
    name: "local-browser-mcp",
    version: PACKAGE_VERSION,
  });

  server.tool(
    "browser_status",
    "Check connection status to the local Chrome/Edge/Brave browser via CDP, showing browser version, CDP URL, open tab count, and detected local browsers.",
    {},
    async () => {
      try {
        const version = await manager.ensureConnected();
        const tabs = await manager.listTabs();
        const preferences = manager.getEffectivePreferences();
        return okJson({
          connected: true,
          cdpUrl: manager.config.cdpUrl,
          downloadDir: preferences.downloadDir ?? manager.config.downloadDir,
          preferredChannel: preferences.preferredChannel,
          profileMode: preferences.profileMode ?? "research",
          preferredProfile: preferences.preferredProfile,
          security: manager.getEffectiveSecurityPolicy(),
          browser: version.Browser,
          protocolVersion: version["Protocol-Version"],
          userAgent: version["User-Agent"],
          openTabs: tabs.length,
        });
      } catch (err) {
        const ecosystem = await manager.discoverEcosystem();
        return okJson({
          connected: false,
          cdpUrl: manager.config.cdpUrl,
          preferences: ecosystem.preferences,
          error: err instanceof Error ? err.message : String(err),
          detectedBrowsers: ecosystem.browsers,
          hint: "Enable chrome://inspect/#remote-debugging (or edge://inspect/#remote-debugging) in your browser, or run `npx local-browser-mcp ui`.",
        });
      }
    }
  );

  server.tool(
    "browser_tabs",
    "List open page tabs in the connected local browser with their tab_id, title, and URL.",
    {},
    async () => {
      try {
        const tabs = await manager.listTabs();
        return okJson({
          count: tabs.length,
          tabs: tabs.map((t) => ({
            tab_id: t.id,
            title: t.title,
            url: t.url,
            ...(t.blocked_by_policy ? { blocked_by_policy: true } : {}),
          })),
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_navigate",
    "Navigate the local browser to a URL (reusing your real browser fingerprint, cookies, and institutional/campus login). Automatically flags if a Cloudflare or human verification challenge is detected.",
    {
      url: z.string().url().describe("Absolute URL to navigate to."),
      tab_id: z.string().optional().describe("Target tab id from browser_tabs. Omit to use the active tab."),
      new_tab: z.boolean().optional().describe("Open in a new tab instead of reusing the current tab."),
      wait_until: z
        .enum(["load", "domcontentloaded", "none"])
        .optional()
        .describe("Lifecycle event to wait for (default: load)."),
      timeout_ms: z.number().int().positive().optional().describe("Navigation timeout in ms (default: 30000)."),
    },
    async (args) => {
      try {
        const res = await manager.navigate(args.url, {
          tabId: args.tab_id,
          newTab: args.new_tab,
          waitUntil: args.wait_until,
          timeoutMs: args.timeout_ms,
        });
        return okJson({
          tab_id: res.tabId,
          url: res.url,
          title: res.title,
          challenge_detected: res.challengeDetected,
          next_step: res.challengeDetected
            ? "A human verification / Cloudflare challenge was detected. Ask the user to click it in their local browser window, and call browser_wait_for_human to resume automatically once cleared."
            : undefined,
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_snapshot",
    "Capture a compact, numbered DOM snapshot of visible & interactive elements (with ref numbers and bounding boxes). Call this before browser_click or browser_type by ref.",
    {
      tab_id: z.string().optional().describe("Target tab id from browser_tabs."),
    },
    async (args) => {
      try {
        const snap = await manager.snapshot(args.tab_id);
        return okJson(snap);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_extract_text",
    "Extract clean visible text from the current page (or a specific CSS selector) — ideal for reading articles, abstracts, tables, or institutional portal pages without raw HTML bloat.",
    {
      tab_id: z.string().optional().describe("Target tab id from browser_tabs."),
      selector: z.string().optional().describe("Optional CSS selector to scope extraction (defaults to document.body)."),
      max_chars: z.number().int().positive().max(200000).optional().describe("Max characters to return (default: 30000)."),
    },
    async (args) => {
      try {
        const res = await manager.extractText({
          tabId: args.tab_id,
          selector: args.selector,
          maxChars: args.max_chars,
        });
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_click",
    "[Write] Click an element in the local browser using a ref from browser_snapshot, a CSS selector, or viewport x/y coordinates. Guarded by domain policy and cross-origin write protection.",
    {
      tab_id: z.string().optional().describe("Target tab id."),
      ref: z.number().int().positive().optional().describe("Ref number from the latest browser_snapshot."),
      selector: z.string().optional().describe("CSS selector to click."),
      x: z.number().optional().describe("Viewport X coordinate in CSS pixels (pair with y)."),
      y: z.number().optional().describe("Viewport Y coordinate in CSS pixels (pair with x)."),
      confirm_write: z
        .boolean()
        .optional()
        .describe("Explicitly confirm a cross-origin write operation after user review."),
    },
    async (args) => {
      try {
        const res = await manager.click({
          tabId: args.tab_id,
          ref: args.ref,
          selector: args.selector,
          x: args.x,
          y: args.y,
          confirmWrite: args.confirm_write,
        });
        return okJson({ tab_id: res.tabId, clicked: { x: res.x, y: res.y } });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_type",
    "[Write] Type text into the focused element, or click a target (ref, selector, or x/y) first and then insert text. Guarded by domain policy and cross-origin write protection.",
    {
      text: z.string().describe("Text to insert."),
      tab_id: z.string().optional().describe("Target tab id."),
      ref: z.number().int().positive().optional().describe("Ref number from the latest browser_snapshot."),
      selector: z.string().optional().describe("CSS selector to focus before typing."),
      x: z.number().optional().describe("Viewport X coordinate."),
      y: z.number().optional().describe("Viewport Y coordinate."),
      clear_first: z.boolean().optional().describe("Clear existing input value before typing."),
      confirm_write: z
        .boolean()
        .optional()
        .describe("Explicitly confirm a cross-origin write operation after user review."),
    },
    async (args) => {
      try {
        const res = await manager.type({
          tabId: args.tab_id,
          text: args.text,
          ref: args.ref,
          selector: args.selector,
          x: args.x,
          y: args.y,
          clearFirst: args.clear_first,
          confirmWrite: args.confirm_write,
        });
        return okJson({ tab_id: res.tabId, typed_chars: res.length });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_press",
    "[Write] Press a single keyboard key (Enter, Tab, Escape, Backspace, Delete, Space, ArrowUp/Down/Left/Right, PageUp/Down, Home, End, or a single character).",
    {
      key: z.string().describe("Key name or single character."),
      tab_id: z.string().optional().describe("Target tab id."),
      confirm_write: z
        .boolean()
        .optional()
        .describe("Explicitly confirm a cross-origin write operation after user review."),
    },
    async (args) => {
      try {
        const res = await manager.press({
          tabId: args.tab_id,
          key: args.key,
          confirmWrite: args.confirm_write,
        });
        return okJson({ tab_id: res.tabId, pressed: res.key });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_scroll",
    "Scroll the page vertically or horizontally using a real mouse wheel event.",
    {
      tab_id: z.string().optional().describe("Target tab id."),
      delta_x: z.number().optional().describe("Horizontal scroll delta in pixels (positive = right)."),
      delta_y: z.number().optional().describe("Vertical scroll delta in pixels (positive = down, default: 600)."),
      x: z.number().optional().describe("Viewport X where wheel lands."),
      y: z.number().optional().describe("Viewport Y where wheel lands."),
    },
    async (args) => {
      try {
        const res = await manager.scroll({
          tabId: args.tab_id,
          deltaX: args.delta_x,
          deltaY: args.delta_y,
          x: args.x,
          y: args.y,
        });
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_screenshot",
    "Capture a screenshot of the current browser viewport (or clipped region) and return it as an image.",
    {
      tab_id: z.string().optional().describe("Target tab id."),
      format: z.enum(["png", "jpeg"]).optional().describe("Image format (default: png)."),
      full_page: z.boolean().optional().describe("Capture beyond viewport."),
      clip: z
        .object({
          x: z.number(),
          y: z.number(),
          width: z.number().positive(),
          height: z.number().positive(),
          scale: z.number().positive().optional(),
        })
        .optional()
        .describe("Optional clip region in CSS pixels."),
    },
    async (args) => {
      try {
        const shot = await manager.screenshot({
          tabId: args.tab_id,
          format: args.format,
          fullPage: args.full_page,
          clip: args.clip,
        });
        return {
          content: [
            {
              type: "image" as const,
              data: shot.dataBase64,
              mimeType: shot.mimeType,
            },
          ],
        };
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_download",
    "[Write] Download a PDF, Supporting Information (SI), dataset, or file directly through the user's already-authorized browser session and save it to disk. Guarded by domain policy and cross-origin write checks.",
    {
      url: z.string().url().describe("File URL to download (e.g. publisher PDF or SI link)."),
      tab_id: z.string().optional().describe("Tab on the same origin/session to perform the authenticated fetch."),
      save_path: z
        .string()
        .optional()
        .describe("Destination file path or directory. Defaults to the server download directory."),
      filename: z.string().optional().describe("Optional explicit filename override."),
      timeout_ms: z.number().int().positive().optional().describe("Download timeout in ms (default: 60000)."),
      confirm_write: z
        .boolean()
        .optional()
        .describe("Explicitly confirm a cross-origin download after user review."),
    },
    async (args) => {
      try {
        const res = await manager.downloadFile({
          tabId: args.tab_id,
          url: args.url,
          savePath: args.save_path,
          filename: args.filename,
          timeoutMs: args.timeout_ms,
          confirmWrite: args.confirm_write,
        });
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_wait_for_human",
    "Bring the tab to focus and wait for the human user to complete a human verification / CAPTCHA / institutional SSO login in their local browser, returning automatically once cleared.",
    {
      tab_id: z.string().optional().describe("Target tab id."),
      reason: z.string().optional().describe("Short explanation shown in logs of what the user needs to complete."),
      url_contains: z.string().optional().describe("Optional substring the final URL must contain after human action."),
      selector: z.string().optional().describe("Optional CSS selector that must appear after human action."),
      timeout_ms: z.number().int().positive().max(300000).optional().describe("Wait timeout in ms (default: 120000)."),
    },
    async (args) => {
      try {
        const res = await manager.waitForHuman({
          tabId: args.tab_id,
          reason: args.reason,
          urlContains: args.url_contains,
          selector: args.selector,
          timeoutMs: args.timeout_ms,
        });
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_evaluate",
    "[High-Risk Write] Execute a JavaScript expression in the page context. Disabled by default under least-privilege security policy unless security.allowEvaluate=true is configured.",
    {
      expression: z.string().describe("JavaScript expression to evaluate."),
      tab_id: z.string().optional().describe("Target tab id."),
      confirm_write: z
        .boolean()
        .optional()
        .describe("Explicitly confirm cross-origin execution when allowEvaluate=true."),
    },
    async (args) => {
      try {
        const res = await manager.evaluate({
          tabId: args.tab_id,
          expression: args.expression,
          confirmWrite: args.confirm_write,
        });
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_console",
    "Read recent console log/warn/error entries captured from the browser tab.",
    {
      tab_id: z.string().optional().describe("Target tab id."),
      limit: z.number().int().positive().max(200).optional().describe("Max entries to return (default: 50)."),
    },
    async (args) => {
      try {
        const res = await manager.getConsole({ tabId: args.tab_id, limit: args.limit });
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_network",
    "Read recent network requests (URL, method, HTTP status, MIME type, errors) observed in the browser tab — useful for finding actual PDF/SI download endpoints.",
    {
      tab_id: z.string().optional().describe("Target tab id."),
      limit: z.number().int().positive().max(300).optional().describe("Max entries to return (default: 50)."),
    },
    async (args) => {
      try {
        const res = await manager.getNetwork({ tabId: args.tab_id, limit: args.limit });
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_discover",
    "Auto-discover all installed local browsers (Chrome, Edge, Brave, Chromium), their live remote-debugging status, all user profiles/accounts, and the active browser preference.",
    {},
    async () => {
      try {
        const ecosystem = await manager.discoverEcosystem();
        return okJson(ecosystem);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_select",
    "Switch the preferred local browser (auto, chrome, edge, brave, chromium), profile isolation mode (research, managed, attach), and optional profile directory.",
    {
      channel: z
        .enum(["auto", "chrome", "edge", "brave", "chromium"])
        .describe("Preferred browser channel (use 'auto' for automatic selection)."),
      profile_mode: z
        .enum(["research", "managed", "attach"])
        .optional()
        .describe("Isolation mode: 'research' (isolated Research Profile, recommended), 'managed', or 'attach' (everyday browser)."),
      profile_directory: z
        .string()
        .optional()
        .describe("Optional browser profile directory name (e.g. 'Default', 'Profile 18')."),
      download_dir: z
        .string()
        .optional()
        .describe("Optional persistent default download directory."),
    },
    async (args) => {
      try {
        const res = await manager.selectBrowser({
          channel: args.channel,
          profileMode: args.profile_mode,
          profileDirectory: args.profile_directory,
          downloadDir: args.download_dir,
        });
        return okJson({
          saved: true,
          preferences: res.preferences,
          browsers: res.ecosystem.browsers.map((b) => ({
            channel: b.channel,
            name: b.name,
            inspectUrl: b.inspectUrl,
            researchProfileDir: b.researchProfileDir,
            liveResearchDebug: Boolean(b.researchActivePort?.live),
            liveDefaultDebug: Boolean(b.defaultActivePort?.live),
            liveManagedDebug: Boolean(b.managedActivePort?.live),
            profileCount: b.profiles.length,
          })),
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_launch_research",
    "Launch an isolated Research Browser Profile physically separated from the user's everyday personal cookies, banking, and email logins. Recommended for academic/institutional sessions.",
    {
      channel: z
        .enum(["chrome", "edge", "brave", "chromium"])
        .optional()
        .describe("Browser channel to launch (defaults to preferred or first detected browser)."),
      start_url: z
        .string()
        .url()
        .optional()
        .describe("Optional initial academic portal or library login URL to open."),
    },
    async (args) => {
      try {
        const res = await manager.launchResearchBrowser({
          channel: args.channel,
          startUrl: args.start_url,
        });
        return okJson({
          ...res,
          message:
            "Isolated Research Browser Profile launched. Log in only to your university library / WebVPN / publisher accounts in this window; personal banking/email cookies remain completely separated.",
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_extract_links",
    "Scan the current page for PDF, Supporting Information (SI), dataset (.zip/.docx/.xlsx/.csv/.cif), and DOI links, returning categorized URLs ready for browser_download.",
    {
      tab_id: z.string().optional().describe("Target tab id."),
      include_other: z.boolean().optional().describe("Include general non-academic links as well (default: false)."),
    },
    async (args) => {
      try {
        const res = await manager.extractLinks({
          tabId: args.tab_id,
          includeOther: args.include_other,
        });
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.tool(
    "browser_close_tab",
    "Close a specific tab (or the current active tab) in the connected local browser.",
    {
      tab_id: z.string().optional().describe("Tab id to close. Omit to close the active tab."),
    },
    async (args) => {
      try {
        const res = await manager.closeTab(args.tab_id);
        return okJson(res);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

export function createDefaultConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const cdpUrl = overrides.cdpUrl || process.env.LOCAL_BROWSER_CDP_URL || "http://127.0.0.1:9222";
  const downloadDir =
    overrides.downloadDir ||
    process.env.LOCAL_BROWSER_DOWNLOAD_DIR ||
    process.cwd();

  const envChannel = process.env.LOCAL_BROWSER_CHANNEL as ServerConfig["browserChannel"] | undefined;
  const explicitChannel = overrides.browserChannel ?? envChannel;
  const envMode = process.env.LOCAL_BROWSER_PROFILE_MODE as ServerConfig["profileMode"] | undefined;

  return {
    cdpUrl,
    port: overrides.port ?? Number(process.env.LOCAL_BROWSER_HTTP_PORT || 3845),
    host: overrides.host ?? process.env.LOCAL_BROWSER_HTTP_HOST ?? "127.0.0.1",
    downloadDir,
    autoLaunch: overrides.autoLaunch ?? process.env.LOCAL_BROWSER_AUTO_LAUNCH === "1",
    profileMode: overrides.profileMode ?? envMode,
    browserChannel: explicitChannel,
    browserChannelExplicit: Boolean(explicitChannel),
    browserPath: overrides.browserPath ?? process.env.LOCAL_BROWSER_PATH,
    userDataDir: overrides.userDataDir ?? process.env.LOCAL_BROWSER_USER_DATA_DIR,
    profileDirectory: overrides.profileDirectory ?? process.env.LOCAL_BROWSER_PROFILE_DIR,
    connectTimeoutMs: overrides.connectTimeoutMs ?? 15000,
    preferencesPath: overrides.preferencesPath,
    security: overrides.security,
  };
}

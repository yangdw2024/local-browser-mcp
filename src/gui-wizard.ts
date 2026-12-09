import http from "node:http";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import type { AddressInfo } from "node:net";
import {
  discoverBrowserEcosystem,
  launchLocalBrowser,
  resolveBrowserEndpoint,
} from "./browser-launcher.js";
import {
  detectManagedClients,
  installForClient,
  uninstallForClient,
  type ManagedClientId,
} from "./auto-installer.js";
import { normalizeChannel, savePreferences } from "./preferences.js";
import { PACKAGE_VERSION } from "./mcp-server.js";
import { HttpPayloadError, isHostAllowedForHttp, isOriginAllowedForHttp } from "./transports.js";
import type { BrowserChannel } from "./types.js";

export interface GuiWizardOptions {
  port?: number;
  cdpUrl?: string;
  openBrowser?: boolean;
}

export interface GuiWizardHandle {
  server: http.Server;
  url: string;
  port: number;
  csrfToken: string;
  close: () => Promise<void>;
}

function openUrlInSystemBrowser(url: string): void {
  try {
    if (process.platform === "win32") {
      const child = spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" });
      child.unref();
    } else if (process.platform === "darwin") {
      const child = spawn("open", [url], { detached: true, stdio: "ignore" });
      child.unref();
    } else {
      const child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
      child.unref();
    }
  } catch {
    // Non-fatal: user can open the printed URL manually
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > 64 * 1024) {
      throw new HttpPayloadError(413, "Request body too large");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new HttpPayloadError(400, "Malformed JSON body");
  }
}

function renderWizardHtml(csrfToken: string, cdpUrl: string, cspNonce: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Local Browser MCP — 一键可视化安装与浏览器选择</title>
<style>
  :root {
    --bg: #0f172a;
    --panel: #1e293b;
    --panel-2: #0b1220;
    --border: #334155;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --green: #34d399;
    --amber: #fbbf24;
    --red: #f87171;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: radial-gradient(circle at top, #172554 0%, var(--bg) 52%);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    line-height: 1.55;
    padding: 28px 16px 64px;
  }
  .wrap { max-width: 900px; margin: 0 auto; }
  .hero {
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
    margin-bottom: 22px; flex-wrap: wrap;
  }
  .hero h1 { margin: 0; font-size: 24px; letter-spacing: -0.01em; }
  .hero p { margin: 4px 0 0; color: var(--muted); font-size: 14px; }
  .pill {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 600;
    background: rgba(56,189,248,0.14); color: var(--accent); border: 1px solid rgba(56,189,248,0.3);
  }
  .pill.ok { background: rgba(52,211,153,0.15); color: var(--green); border-color: rgba(52,211,153,0.35); }
  .pill.warn { background: rgba(251,191,36,0.14); color: var(--amber); border-color: rgba(251,191,36,0.35); }
  .card {
    background: rgba(30,41,59,0.88);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 20px 22px;
    margin-bottom: 18px;
    backdrop-filter: blur(8px);
  }
  .card h2 {
    margin: 0 0 6px; font-size: 17px; display: flex; align-items: center; gap: 10px;
  }
  .step-num {
    display: inline-flex; width: 26px; height: 26px; border-radius: 50%;
    align-items: center; justify-content: center; font-size: 13px; font-weight: 700;
    background: var(--accent); color: #0f172a;
  }
  .sub { margin: 0 0 14px; color: var(--muted); font-size: 13.5px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  button {
    border: 0; border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600;
    cursor: pointer; transition: transform .06s ease, opacity .15s ease;
  }
  button:active { transform: translateY(1px); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-primary { background: linear-gradient(135deg, #38bdf8, #34d399); color: #0f172a; }
  .btn-secondary { background: #334155; color: var(--text); }
  .btn-danger { background: rgba(248,113,113,0.18); color: var(--red); border: 1px solid rgba(248,113,113,0.35); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 12px; margin-top: 14px; }
  .item {
    background: var(--panel-2); border: 1px solid var(--border); border-radius: 12px;
    padding: 13px 14px; display: flex; flex-direction: column; gap: 8px;
  }
  .item.detected { border-color: rgba(56,189,248,0.55); }
  .item.configured { border-color: rgba(52,211,153,0.7); }
  .item-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .item-title { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 14.5px; }
  .item-path { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px; color: var(--muted); word-break: break-all; }
  .item-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
  .item-actions button { padding: 6px 12px; font-size: 12.5px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip {
    background: #1e293b; border: 1px solid #334155; color: #cbd5e1;
    border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 500; cursor: pointer;
  }
  .chip.active { border-color: #38bdf8; color: #38bdf8; background: rgba(56,189,248,0.12); }
  .log {
    margin-top: 14px; background: #020617; border: 1px solid #1e293b; border-radius: 10px;
    padding: 12px; font-family: ui-monospace, Consolas, monospace; font-size: 12px;
    color: #cbd5e1; white-space: pre-wrap; max-height: 220px; overflow: auto; display: none;
  }
  .log.show { display: block; }
  .tip-box {
    background: rgba(56,189,248,0.08); border: 1px solid rgba(56,189,248,0.25);
    border-radius: 10px; padding: 12px 14px; font-size: 13px; color: #e2e8f0;
  }
  code {
    background: rgba(15,23,42,0.8); padding: 2px 6px; border-radius: 6px;
    font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; color: #7dd3fc;
  }
  input[type="checkbox"] { width: 16px; height: 16px; accent-color: #38bdf8; cursor: pointer; }
</style>
</head>
<body>
<div class="wrap">
  <div class="hero">
    <div>
      <h1>Local Browser MCP 一键安装与浏览器选择</h1>
      <p>自动发现本机 Chrome / Edge / Brave 及其登录账号，点一下即可切换或挂载给你的所有 AI Agent</p>
    </div>
    <span class="pill">v${PACKAGE_VERSION} · 本机 127.0.0.1</span>
  </div>

  <!-- Step 1: Auto-discovered Browsers -->
  <div class="card">
    <h2><span class="step-num">1</span>自动探索并选择你的本地浏览器</h2>
    <p class="sub">
      <b>隔离科研模式（默认推荐，Cookie 物理隔离）</b>：点击「启动科研隔离窗口」，只在该隔离窗口里登录高校图书馆/WebVPN/学术出版商，与你的日常网银、邮箱、密码库完全物理隔离。<br/>
      <b>直连日常浏览器</b>：也可以在目标浏览器地址栏打开对应的 <code>inspect/#remote-debugging</code> 地址并勾选允许远程调试（默认已启用高危敏感域拦截保护）。
    </p>
    <div class="row">
      <div id="browser-status"><span class="pill warn">正在扫描本机浏览器与账号…</span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn-secondary" id="btn-select-auto">设为自动选择</button>
        <button class="btn-secondary" id="btn-refresh-status">重新扫描</button>
      </div>
    </div>
    <div id="browser-list" class="grid"></div>
    <div id="browser-log" class="log"></div>
  </div>

  <!-- Step 2: Agents -->
  <div class="card">
    <h2><span class="step-num">2</span>一键挂载到 AI Agent（自动备份原配置，安全无损）</h2>
    <p class="sub">已自动标出你电脑上检测到的 AI 客户端。勾选后点「一键全部启用已勾选」，重启对应 AI 客户端即可直接使用。</p>
    <div class="row" style="margin-bottom:6px;">
      <div style="font-size:13px;color:var(--muted);">CDP 地址：<code>${cdpUrl}</code>（已启用自动拉起 <code>--auto-launch</code>）</div>
      <div style="display:flex;gap:8px;">
        <button class="btn-primary" id="btn-install-all">一键全部启用已勾选</button>
      </div>
    </div>
    <div id="client-list" class="grid"></div>
    <div id="action-log" class="log"></div>
  </div>

  <!-- Step 3: DSH & Web -->
  <div class="card">
    <h2><span class="step-num">3</span>DeepSeek Harness (DSH) 与豆包网页端说明</h2>
    <div class="tip-box">
      <div style="margin-bottom:8px;"><b>• DeepSeek Harness (DSH)</b>：安装插件 <code>local-browser-mcp</code> 后，在 DSH 左侧 <b>设置 → 本地浏览器</b> 里也能直接可视化切换 Chrome / Edge 与账号！</div>
      <div><b>• 豆包 / 扣子 / 需要 HTTP 地址的 Agent</b>：如需 HTTP MCP 接口，运行 <code>npx local-browser-mcp serve --http --port 3845 --auto-launch</code> 后填入 <code>http://127.0.0.1:3845/mcp</code>。</div>
    </div>
  </div>
</div>

<script nonce="${cspNonce}">
const CSRF = ${JSON.stringify(csrfToken)};
let latestClients = [];

function showLog(id, text) {
  const el = document.getElementById(id);
  el.textContent = text;
  el.classList.add('show');
}

async function api(path, method = 'GET', body) {
  const headers = { 'X-CSRF-Token': CSRF };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function refreshStatus() {
  try {
    const data = await api('/api/status');
    const bEl = document.getElementById('browser-status');
    const pref = data.preferences || { preferredChannel: 'auto' };
    if (data.cdpReachable) {
      bEl.innerHTML =
        '<span class="pill ok">已连通：' + escapeHtml(data.connectedBrowser?.browser || 'Chrome/Edge') + '</span>' +
        ' <span class="pill">当前偏好：' + escapeHtml(pref.preferredChannel) + (pref.preferredProfile ? ' / ' + escapeHtml(pref.preferredProfile) : '') + '</span>';
    } else {
      bEl.innerHTML =
        '<span class="pill warn">未连接调试端口</span>' +
        ' <span class="pill">当前偏好：' + escapeHtml(pref.preferredChannel) + '</span>';
    }
    renderBrowsers(data.ecosystem?.browsers || [], pref);
    latestClients = data.clients || [];
    renderClients(latestClients);
  } catch (err) {
    showLog('action-log', '刷新状态失败：' + err.message);
  }
}

function renderBrowsers(browsers, pref) {
  const list = document.getElementById('browser-list');
  list.innerHTML = '';
  for (const b of browsers) {
    const selected = pref.preferredChannel === b.channel;
    const liveResearch = Boolean(b.researchActivePort && b.researchActivePort.live);
    const liveDirect = Boolean(b.defaultActivePort && b.defaultActivePort.live);
    const liveManaged = Boolean(b.managedActivePort && b.managedActivePort.live);
    const statusPill = liveResearch
      ? '<span class="pill ok">科研隔离窗口运行中</span>'
      : liveDirect
        ? '<span class="pill ok">日常窗口已直连</span>'
        : liveManaged
          ? '<span class="pill ok">专属窗口运行中</span>'
          : '<span class="pill warn">未开启调试</span>';

    const profilesHtml = (b.profiles || []).length
      ? '<div class="chips">' + b.profiles.map(p => {
          const active = selected && pref.preferredProfile === p.profileDirectory;
          const label = p.email ? (p.name + ' (' + p.email + ')') : p.name;
          return '<button class="chip ' + (active ? 'active' : '') + '" data-action="select-browser" data-channel="' + escapeHtml(b.channel) + '" data-profile="' + escapeHtml(p.profileDirectory) + '">' + escapeHtml(label) + '</button>';
        }).join('') + '</div>'
      : '<div class="item-path">未检测到已保存的账号配置</div>';

    const div = document.createElement('div');
    div.className = 'item ' + (selected ? 'configured' : 'detected');
    div.innerHTML =
      '<div class="item-top">' +
        '<div class="item-title">' + escapeHtml(b.name) + '</div>' +
        '<div>' + statusPill + (selected ? ' <span class="pill">当前选用</span>' : '') + '</div>' +
      '</div>' +
      '<div class="item-path">' + escapeHtml(b.executablePath) + '</div>' +
      '<div class="item-path">直连调试页：<code>' + escapeHtml(b.inspectUrl) + '</code></div>' +
      profilesHtml +
      '<div class="item-actions">' +
        '<button class="' + (selected ? 'btn-secondary' : 'btn-primary') + '" data-action="select-browser" data-channel="' + escapeHtml(b.channel) + '" data-profile="">' + (selected ? '当前已选用' : '切换为此浏览器') + '</button>' +
        '<button class="btn-secondary" data-action="launch-browser" data-channel="' + escapeHtml(b.channel) + '">启动科研隔离窗口</button>' +
        '<button class="btn-secondary" data-action="copy-text" data-text="' + escapeHtml(b.inspectUrl) + '">复制调试地址</button>' +
      '</div>';
    list.appendChild(div);
  }
}

function renderClients(clients) {
  const list = document.getElementById('client-list');
  list.innerHTML = '';
  for (const c of clients) {
    const div = document.createElement('div');
    div.className = 'item' + (c.configured ? ' configured' : (c.detected ? ' detected' : ''));
    const badge = c.configured
      ? '<span class="pill ok">已启用</span>'
      : (c.detected ? '<span class="pill">已检测到</span>' : '<span class="pill warn">未检测到</span>');
    const checked = (c.detected || c.configured) ? 'checked' : '';
    div.innerHTML =
      '<div class="item-top">' +
        '<label class="item-title">' +
          '<input type="checkbox" data-client="' + escapeHtml(c.id) + '" ' + checked + ' />' +
          '<span>' + escapeHtml(c.zhName) + '</span>' +
        '</label>' +
        badge +
      '</div>' +
      '<div class="item-path">' + escapeHtml(c.configPath) + '</div>' +
      '<div class="item-actions">' +
        '<button class="btn-secondary" data-action="apply-one" data-client="' + escapeHtml(c.id) + '" data-mode="install">' + (c.configured ? '重新写入' : '启用') + '</button>' +
        (c.configured ? '<button class="btn-danger" data-action="apply-one" data-client="' + escapeHtml(c.id) + '" data-mode="uninstall">卸载</button>' : '') +
      '</div>';
    list.appendChild(div);
  }
}

document.addEventListener('click', (ev) => {
  const btn = ev.target && ev.target.closest ? ev.target.closest('button[data-action]') : null;
  if (!btn) return;
  const action = btn.getAttribute('data-action');
  if (action === 'select-browser') {
    selectBrowser(btn.getAttribute('data-channel') || 'auto', btn.getAttribute('data-profile') || '');
  } else if (action === 'launch-browser') {
    launchBrowser(btn.getAttribute('data-channel') || 'chrome');
  } else if (action === 'copy-text') {
    copyText(btn.getAttribute('data-text') || '');
  } else if (action === 'apply-one') {
    applyOne(btn.getAttribute('data-client') || '', btn.getAttribute('data-mode') || 'install');
  }
});

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showLog('browser-log', '已复制到剪贴板：' + text + '\\n请在对应浏览器地址栏粘贴打开并勾选 Allow remote debugging。');
  } catch (_) {
    showLog('browser-log', '请手动复制打开：' + text);
  }
}

async function selectBrowser(channel, profileDirectory) {
  try {
    const res = await api('/api/select', 'POST', { preferredChannel: channel, preferredProfile: profileDirectory });
    showLog('browser-log', '已切换偏好浏览器为：' + res.preferences.preferredChannel + (res.preferences.preferredProfile ? ' (' + res.preferences.preferredProfile + ')' : '') + '\\n所有已挂载的 AI Agent 下次调用时将自动生效！');
    await refreshStatus();
  } catch (err) {
    showLog('browser-log', '切换失败：' + err.message);
  }
}

async function launchBrowser(channel) {
  try {
    const res = await api('/api/launch', 'POST', { channel });
    showLog('browser-log', '浏览器已启动：' + res.browser + '\\n配置文件目录：' + res.userDataDir + '\\n现在你可以在该浏览器里登录校园网/出版商，登录态会自动永久保留。');
    await refreshStatus();
  } catch (err) {
    showLog('browser-log', '启动浏览器失败：' + err.message);
  }
}

async function applyOne(clientId, mode) {
  try {
    const res = await api('/api/apply', 'POST', { clients: [clientId], mode });
    formatResults(res.results);
    await refreshStatus();
  } catch (err) {
    showLog('action-log', '操作失败：' + err.message);
  }
}

async function installSelected() {
  const boxes = [...document.querySelectorAll('input[data-client]:checked')];
  const ids = boxes.map(b => b.getAttribute('data-client'));
  if (ids.length === 0) {
    showLog('action-log', '请至少勾选一个 AI 客户端。');
    return;
  }
  const btn = document.getElementById('btn-install-all');
  btn.disabled = true;
  try {
    const res = await api('/api/apply', 'POST', { clients: ids, mode: 'install' });
    formatResults(res.results);
    await refreshStatus();
  } catch (err) {
    showLog('action-log', '批量启用失败：' + err.message);
  } finally {
    btn.disabled = false;
  }
}

function formatResults(results) {
  const lines = (results || []).map(r => {
    let line = '[' + r.action.toUpperCase() + '] ' + r.name + ' — ' + r.message;
    if (r.backupPath) line += '\\n    备份文件: ' + r.backupPath;
    return line;
  });
  showLog('action-log', lines.join('\\n') + '\\n\\n提示：请重启已配置的 AI 客户端以加载新的 MCP 工具。');
}

document.getElementById('btn-select-auto')?.addEventListener('click', () => selectBrowser('auto', ''));
document.getElementById('btn-refresh-status')?.addEventListener('click', () => refreshStatus());
document.getElementById('btn-install-all')?.addEventListener('click', () => installSelected());
refreshStatus();
</script>
</body>
</html>`;
}

export async function startGuiWizard(opts: GuiWizardOptions = {}): Promise<GuiWizardHandle> {
  const cdpUrl = opts.cdpUrl || process.env.LOCAL_BROWSER_CDP_URL || "http://127.0.0.1:9222";
  const csrfToken = randomBytes(24).toString("hex");
  const cspNonce = randomBytes(16).toString("base64");
  const html = renderWizardHtml(csrfToken, cdpUrl, cspNonce);
  const hostCfg = { host: "127.0.0.1" };

  const server = http.createServer(async (req, res) => {
    if (req.headers.host !== undefined && !isHostAllowedForHttp(req.headers.host, hostCfg)) {
      res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Forbidden host" }));
      return;
    }
    if (!isOriginAllowedForHttp(req, {})) {
      res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Forbidden origin" }));
      return;
    }
    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://${req.headers.host || "127.0.0.1"}`);
    } catch {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Malformed request URL" }));
      return;
    }

    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "content-security-policy": `default-src 'self'; script-src 'nonce-${cspNonce}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'`,
      });
      res.end(html);
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      const token = req.headers["x-csrf-token"];
      if (token !== csrfToken) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid or missing CSRF token" }));
        return;
      }

      try {
        if (req.method === "GET" && url.pathname === "/api/status") {
          const ecosystem = await discoverBrowserEcosystem(cdpUrl);
          const prefChannel = ecosystem.preferences.preferredChannel;
          const endpoint = await resolveBrowserEndpoint(cdpUrl, prefChannel, 1500);
          const clients = detectManagedClients();
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              version: PACKAGE_VERSION,
              cdpUrl,
              cdpReachable: Boolean(endpoint),
              connectedBrowser: endpoint
                ? { browser: endpoint.browserHint || "Chrome/Edge", source: endpoint.source }
                : null,
              preferences: ecosystem.preferences,
              ecosystem,
              detectedBrowsers: ecosystem.browsers,
              clients,
            })
          );
          return;
        }

        if (req.method === "POST" && url.pathname === "/api/select") {
          const body = await readJsonBody(req);
          const preferences = savePreferences({
            preferredChannel: normalizeChannel(body.preferredChannel),
            preferredProfile: typeof body.preferredProfile === "string" ? body.preferredProfile : "",
          });
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, preferences }));
          return;
        }

        if (req.method === "POST" && url.pathname === "/api/launch") {
          const body = await readJsonBody(req);
          const portMatch = cdpUrl.match(/:(\d+)$/);
          const port = portMatch ? Number(portMatch[1]) : 9222;
          const channel =
            typeof body.channel === "string" && body.channel !== "auto"
              ? (body.channel as BrowserChannel)
              : undefined;
          const launched = await launchLocalBrowser({ port, channel, profileMode: "research" });
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              cdpUrl: launched.cdpUrl,
              browser: launched.version.Browser,
              userDataDir: launched.userDataDir,
            })
          );
          return;
        }

        if (req.method === "POST" && url.pathname === "/api/apply") {
          const body = await readJsonBody(req);
          const clients = Array.isArray(body.clients) ? (body.clients as ManagedClientId[]) : [];
          const mode = body.mode === "uninstall" ? "uninstall" : "install";
          const results = clients.map((cid) =>
            mode === "uninstall"
              ? uninstallForClient(cid)
              : installForClient(cid, { cdpUrl, autoLaunch: true })
          );
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ results }));
          return;
        }
      } catch (err) {
        const status = err instanceof HttpPayloadError ? err.status : 500;
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        return;
      }
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  await new Promise<void>((resolve) => {
    server.listen(opts.port ?? 0, "127.0.0.1", () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const wizardUrl = `http://127.0.0.1:${addr.port}/`;

  console.log(`\nLocal Browser MCP 可视化安装向导已启动：`);
  console.log(`  ${wizardUrl}`);
  console.log(`按 Ctrl+C 可关闭向导服务。\n`);

  if (opts.openBrowser !== false) {
    openUrlInSystemBrowser(wizardUrl);
  }

  return {
    server,
    url: wizardUrl,
    port: addr.port,
    csrfToken,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

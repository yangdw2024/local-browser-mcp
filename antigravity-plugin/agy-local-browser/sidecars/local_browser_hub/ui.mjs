export function createSidecarHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Local Browser &amp; Gemini Gateway</title>
<style>
  :root {
    --lbm-bg: var(--background, #0d1117);
    --lbm-fg: var(--foreground, #e6edf3);
    --lbm-muted: color-mix(in srgb, var(--foreground, #e6edf3) 76%, transparent);
    --lbm-card: color-mix(in srgb, var(--foreground, #e6edf3) 5%, var(--background, #0d1117));
    --lbm-border: color-mix(in srgb, var(--foreground, #e6edf3) 16%, transparent);
    --lbm-input-bg: color-mix(in srgb, var(--foreground, #e6edf3) 8%, var(--background, #0d1117));
    --lbm-accent: #38bdf8;
    --lbm-accent-bg: rgba(56, 189, 248, 0.16);
    --lbm-ok: #34d399;
    --lbm-ok-bg: rgba(52, 211, 153, 0.16);
    --lbm-warn: #fbbf24;
    --lbm-warn-bg: rgba(251, 191, 36, 0.16);
    --lbm-err: #f87171;
    --lbm-err-bg: rgba(248, 113, 113, 0.16);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    background: var(--lbm-bg);
    color: var(--lbm-fg);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: 13px;
    line-height: 1.45;
  }
  .app { padding: 12px; }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }
  .title-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .title { font-size: 14px; font-weight: 700; white-space: nowrap; }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: var(--lbm-accent-bg);
    color: var(--lbm-accent);
    white-space: nowrap;
  }
  .pill.ok { background: var(--lbm-ok-bg); color: var(--lbm-ok); }
  .pill.warn { background: var(--lbm-warn-bg); color: var(--lbm-warn); }
  .pill.err { background: var(--lbm-err-bg); color: var(--lbm-err); }
  .header-actions { display: flex; align-items: center; gap: 6px; }
  button {
    appearance: none;
    border: 1px solid var(--lbm-border);
    background: var(--lbm-input-bg);
    color: var(--lbm-fg);
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s, opacity 0.15s;
  }
  button:hover { border-color: var(--lbm-accent); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  button.primary {
    background: #0284c7;
    border-color: #38bdf8;
    color: #ffffff;
    font-weight: 600;
  }
  button.primary:hover { background: #0369a1; }
  button.danger {
    background: var(--lbm-err-bg);
    border-color: var(--lbm-err);
    color: var(--lbm-err);
  }
  .tabs {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--lbm-border);
    margin-bottom: 10px;
    overflow-x: auto;
  }
  .tab {
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    padding: 6px 10px;
    color: var(--lbm-muted);
    font-weight: 600;
    white-space: nowrap;
  }
  .tab:hover { color: var(--lbm-fg); }
  .tab.active {
    color: var(--lbm-accent);
    border-bottom-color: var(--lbm-accent);
  }
  .panel { display: none; }
  .panel.active { display: block; }
  .card {
    background: var(--lbm-card);
    border: 1px solid var(--lbm-border);
    border-radius: 8px;
    padding: 10px;
    margin-bottom: 10px;
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
    font-weight: 600;
    font-size: 12.5px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .field { display: flex; flex-direction: column; gap: 3px; }
  .field.full { grid-column: 1 / -1; }
  label { font-size: 11px; color: var(--lbm-muted); font-weight: 600; }
  input, select, textarea {
    width: 100%;
    background: var(--lbm-input-bg);
    color: var(--lbm-fg);
    border: 1px solid var(--lbm-border);
    border-radius: 6px;
    padding: 5px 8px;
    font-size: 12px;
    font-family: inherit;
  }
  option { background: var(--lbm-bg); color: var(--lbm-fg); }
  input:focus, select:focus, textarea:focus {
    outline: none;
    border-color: var(--lbm-accent);
  }
  .row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .muted { color: var(--lbm-muted); font-size: 11.5px; }
  .toast {
    display: none;
    padding: 7px 10px;
    border-radius: 6px;
    margin-bottom: 8px;
    font-size: 12px;
    border: 1px solid var(--lbm-border);
    background: var(--lbm-card);
  }
  .toast.show { display: block; }
  .toast.ok { border-color: var(--lbm-ok); color: var(--lbm-ok); background: var(--lbm-ok-bg); }
  .toast.err { border-color: var(--lbm-err); color: var(--lbm-err); background: var(--lbm-err-bg); }
  .toast.warn { border-color: var(--lbm-warn); color: var(--lbm-warn); background: var(--lbm-warn-bg); }
  pre {
    margin: 0;
    padding: 8px;
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.28);
    border: 1px solid var(--lbm-border);
    color: var(--lbm-fg);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11.5px;
    overflow-x: auto;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 220px;
  }
  .kv-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--lbm-border);
    margin-bottom: 6px;
  }
  .kv-main { min-width: 0; overflow: hidden; }
  .kv-title { font-weight: 600; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .kv-sub { font-size: 11px; color: var(--lbm-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tool-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .tool-chip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--lbm-border);
    background: var(--lbm-card);
  }
  .wf-grid { display: grid; grid-template-columns: 1fr; gap: 8px; }
  .wf-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 10px;
    border-radius: 8px;
    background: var(--lbm-card);
    border: 1px solid var(--lbm-border);
  }
</style>
</head>
<body>
<div class="app">
  <div class="header">
    <div class="title-wrap">
      <span class="title">Local Browser</span>
      <span id="healthBadge" class="pill">Loading...</span>
    </div>
    <div class="header-actions">
      <button id="langBtn" type="button">EN / 中文</button>
      <button id="refreshBtn" type="button" data-i18n="refresh">刷新</button>
    </div>
  </div>

  <div id="toast" class="toast"></div>

  <div class="tabs">
    <button class="tab active" data-tab="gateway" data-i18n="tabGateway">Gemini 反向网关</button>
    <button class="tab" data-tab="browser" data-i18n="tabBrowser">真实浏览器 CDP</button>
    <button class="tab" data-tab="agents" data-i18n="tabAgents">多 Agent CLI</button>
    <button class="tab" data-tab="workflows" data-i18n="tabWorkflows">快捷工作流</button>
  </div>

  <!-- TAB 1: Gemini Reverse-Control Gateway -->
  <section id="panel-gateway" class="panel active">
    <div class="card">
      <div class="card-head">
        <span data-i18n="gwTitle">OAuth 2.1 多路由总控网关 (/agent/mcp + /browser/mcp)</span>
        <span id="gwBadge" class="pill warn">OFFLINE</span>
      </div>
      <div class="grid">
        <div class="field full">
          <label data-i18n="workspaceLabel">沙盒锁定工作区目录 (--workspace)</label>
          <input id="gwWorkspace" placeholder="Enter local workspace directory">
        </div>
        <div class="field">
          <label data-i18n="gwPort">本地回环端口 (127.0.0.1)</label>
          <input id="gwPort" type="number" min="1024" max="65535" value="8768">
        </div>
        <div class="field">
          <label data-i18n="gwPasscode">OAuth 本地口令 (留空自动生成)</label>
          <input id="gwPasscode" placeholder="auto-generated">
        </div>
        <div class="field full">
          <label data-i18n="oauthClientsLabel">放行的云端 AI OAuth 回调平台</label>
          <div class="row">
            <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;color:var(--lbm-fg);"><input id="ocGemini" type="checkbox" checked style="width:auto;"> Gemini</label>
            <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;color:var(--lbm-fg);"><input id="ocChatgpt" type="checkbox" checked style="width:auto;"> ChatGPT</label>
            <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;color:var(--lbm-fg);"><input id="ocClaude" type="checkbox" checked style="width:auto;"> Claude</label>
          </div>
        </div>
      </div>
      <div class="row" style="margin-top:8px;">
        <button id="startGwBtn" class="primary" type="button" data-i18n="startGw">启动 OAuth 网关</button>
        <button id="stopGwBtn" class="danger" type="button" data-i18n="stopGw">停止网关</button>
      </div>
      <div id="gwInfoBox" style="margin-top:8px;"></div>
    </div>

    <div class="card">
      <div class="card-head">
        <span data-i18n="tunnelTitle">公网 HTTPS 隧道 (自动清 Proxy 防 429)</span>
        <span id="tunnelBadge" class="pill warn">IDLE</span>
      </div>
      <div class="row" style="margin-bottom:8px;">
        <select id="tunnelProvider" style="flex:1; min-width:140px;">
          <option value="cloudflared">Cloudflare Quick Tunnel (免域名 · --protocol http2)</option>
          <option value="tailscale">Tailscale Funnel (固定 *.ts.net HTTPS)</option>
        </select>
        <button id="startTunnelBtn" class="primary" type="button" data-i18n="startTunnel">开启公网隧道</button>
        <button id="stopTunnelBtn" class="danger" type="button" data-i18n="stopTunnel">关闭隧道</button>
      </div>
      <div id="tunnelEndpoints"></div>
      <div class="grid" style="margin-top:6px;">
        <div class="field full">
          <label data-i18n="appNameLabel">Gemini 自定义 App 名称 (避免重名冲突，留空自动处理)</label>
          <input id="devAppName" placeholder="Local Agent Bridge">
        </div>
      </div>
      <div class="row" style="margin-top:6px;">
        <button id="verifyTunnelBtn" type="button" data-i18n="verifyTunnel">公网 OAuth 自检</button>
        <button id="autoConnectDevModeBtn" class="primary" type="button" data-i18n="autoConnectDevMode">一键自动接入 Gemini DevMode</button>
      </div>
      <div id="verifyResult" class="muted" style="margin-top:6px;"></div>
    </div>
  </section>

  <!-- TAB 2: Real Local Browser CDP -->
  <section id="panel-browser" class="panel">
    <div class="card">
      <div class="card-head">
        <span data-i18n="browserTitle">本机真实 Chrome / Edge / Brave (CDP)</span>
        <span id="cdpBadge" class="pill warn">未探测</span>
      </div>
      <div class="grid">
        <div class="field">
          <label>CDP Port</label>
          <input id="cdpPort" type="number" min="1" max="65535" value="9222">
        </div>
        <div class="field">
          <label data-i18n="channel">浏览器通道</label>
          <select id="cdpChannel">
            <option value="auto">auto</option>
            <option value="chrome">chrome</option>
            <option value="edge">edge</option>
            <option value="brave">brave</option>
            <option value="chromium">chromium</option>
          </select>
        </div>
        <div class="field full">
          <label data-i18n="startUrl">初始网址 (可选)</label>
          <input id="cdpUrl" placeholder="https://gemini.google.com/devmode">
        </div>
      </div>
      <div class="row" style="margin-top:8px;">
        <button id="probeCdpBtn" type="button" data-i18n="probeCdp">探测标签页</button>
        <button id="launchBrowserBtn" class="primary" type="button" data-i18n="launchResearch">启动隔离科研浏览器</button>
      </div>
      <div id="cdpSummary" class="muted" style="margin-top:6px;"></div>
      <div id="cdpTabs" style="margin-top:6px;"></div>
    </div>

    <div class="card">
      <div class="card-head">
        <span data-i18n="secTitle">最小权限安全策略</span>
        <span id="secBadge" class="pill ok">standard</span>
      </div>
      <div class="grid">
        <div class="field">
          <label data-i18n="secMode">域名安全模式</label>
          <select id="secMode">
            <option value="standard">standard (拦截银行/邮箱/云后台)</option>
            <option value="research-strict">research-strict (仅学术白名单)</option>
            <option value="custom">custom</option>
          </select>
        </div>
        <div class="field">
          <label data-i18n="writePolicy">写操作权限</label>
          <select id="secWritePolicy">
            <option value="confirm-cross-origin">confirm-cross-origin</option>
            <option value="read-only">read-only</option>
            <option value="allow-allowlisted">allow-allowlisted</option>
            <option value="unrestricted">unrestricted</option>
          </select>
        </div>
      </div>
      <div class="row" style="margin-top:8px;">
        <button id="saveSecBtn" class="primary" type="button" data-i18n="saveSec">保存安全策略</button>
      </div>
    </div>
  </section>

  <!-- TAB 3: Local Agent CLI Matrix & 0-Token Gemini Ask -->
  <section id="panel-agents" class="panel">
    <div class="card">
      <div class="card-head">
        <span data-i18n="agentsTitle">本机可被云端 Gemini 调度的 CLI 矩阵</span>
        <button id="detectToolsBtn" type="button" data-i18n="rescan">重新探测</button>
      </div>
      <div id="toolsGrid" class="tool-grid"></div>
    </div>

    <div class="card">
      <div class="card-head">
        <span data-i18n="askTitle">通道 B：单次确定性直问网页版 Gemini (0 本地额度)</span>
      </div>
      <div class="field">
        <textarea id="askPrompt" rows="3" placeholder="输入问题，通过已登录的网页版 Gemini 单次返回答案（不污染主对话 DOM）"></textarea>
      </div>
      <div class="row" style="margin-top:8px;">
        <button id="askGeminiBtn" class="primary" type="button" data-i18n="askNow">单次提问并关闭标签</button>
      </div>
      <pre id="askOutput" style="margin-top:8px; display:none;"></pre>
    </div>
  </section>

  <!-- TAB 4: Workflows -->
  <section id="panel-workflows" class="panel">
    <div class="wf-grid" id="wfList"></div>
  </section>
</div>

<script src="/preload.js"></script>
<script>
(() => {
  const I18N = {
    zh: {
      refresh: '刷新',
      tabGateway: 'Gemini 反向网关',
      tabBrowser: '真实浏览器 CDP',
      tabAgents: '多 Agent CLI',
      tabWorkflows: '快捷工作流',
      gwTitle: 'OAuth 2.1 多路由总控网关 (/agent/mcp + /browser/mcp)',
      workspaceLabel: '沙盒锁定工作区目录 (--workspace)',
      gwPort: '本地回环端口 (127.0.0.1)',
      gwPasscode: 'OAuth 本地口令 (留空自动生成)',
      oauthClientsLabel: '放行的云端 AI OAuth 回调平台',
      startGw: '启动 OAuth 网关',
      stopGw: '停止网关',
      tunnelTitle: '公网 HTTPS 隧道 (自动清 Proxy 防 429)',
      startTunnel: '开启公网隧道',
      stopTunnel: '关闭隧道',
      verifyTunnel: '公网 OAuth 自检',
      autoConnectDevMode: '一键自动接入 Gemini DevMode',
      appNameLabel: 'Gemini 自定义 App 名称 (防重名冲突，留空自动处理)',
      browserTitle: '本机真实 Chrome / Edge / Brave (CDP)',
      channel: '浏览器通道',
      startUrl: '初始网址 (可选)',
      probeCdp: '探测标签页',
      launchResearch: '启动隔离科研浏览器',
      secTitle: '最小权限安全策略',
      secMode: '域名安全模式',
      writePolicy: '写操作权限',
      saveSec: '保存安全策略',
      agentsTitle: '本机可被云端 Gemini 调度的 CLI 矩阵',
      rescan: '重新探测',
      askTitle: '通道 B：单次确定性直问网页版 Gemini (0 本地额度)',
      askNow: '单次提问并关闭标签',
      sendChat: '发送到对话',
      copy: '复制',
    },
    en: {
      refresh: 'Refresh',
      tabGateway: 'Gemini Gateway',
      tabBrowser: 'Real Browser CDP',
      tabAgents: 'Agent CLIs',
      tabWorkflows: 'Workflows',
      gwTitle: 'OAuth 2.1 Multi-Route Gateway (/agent/mcp + /browser/mcp)',
      workspaceLabel: 'Confined Workspace Root (--workspace)',
      gwPort: 'Loopback Port (127.0.0.1)',
      gwPasscode: 'OAuth Consent Passcode (auto if blank)',
      oauthClientsLabel: 'Allowed Cloud AI OAuth Platforms',
      startGw: 'Start OAuth Gateway',
      stopGw: 'Stop Gateway',
      tunnelTitle: 'Public HTTPS Tunnel (Proxy-Stripped)',
      startTunnel: 'Start Tunnel',
      stopTunnel: 'Stop Tunnel',
      verifyTunnel: 'Verify Public OAuth',
      autoConnectDevMode: '1-Click Auto-Link Gemini DevMode',
      appNameLabel: 'Custom App Name in Gemini (auto-deduplicated if blank)',
      browserTitle: 'Local Chrome / Edge / Brave (CDP)',
      channel: 'Channel',
      startUrl: 'Initial URL (optional)',
      probeCdp: 'Probe Tabs',
      launchResearch: 'Launch Isolated Research Browser',
      secTitle: 'Least-Privilege Security Policy',
      secMode: 'Security Mode',
      writePolicy: 'Write Policy',
      saveSec: 'Save Security Policy',
      agentsTitle: 'Detected Local Agent & Tunnel CLIs',
      rescan: 'Rescan',
      askTitle: 'Channel B: Deterministic 1-Call Gemini Web Ask (0 Local Tokens)',
      askNow: 'Ask & Auto-Close Tab',
      sendChat: 'Send to Chat',
      copy: 'Copy',
    }
  };

  const WORKFLOWS = [
    {
      zhTitle: '1. 一键把本机项目接入网页/手机端 Gemini Developer Mode',
      enTitle: '1. Connect Local Workspace to Gemini Developer Mode',
      zhDesc: '启动 /agent/mcp + /browser/mcp + 公网 HTTPS + OAuth 2.1，并完成只读冒烟验收',
      enDesc: 'Start OAuth 2.1 gateway + HTTPS tunnel and verify Gemini Developer Mode linking.',
      prompt: '请使用 gemini-local-control 技能，检查当前 OAuth 2.1 网关与公网 HTTPS 隧道状态，帮我完成 Gemini Developer Mode 接入与只读冒烟测试（确认零本地 LLM 额度跑通）。'
    },
    {
      zhTitle: '2. 用真实浏览器抓取论文 PDF 与 Supporting Information',
      enTitle: '2. Download Paper PDF & Supporting Information via Real Browser',
      zhDesc: '复用校内已认证浏览器会话，自动提取链接并下载原文与 SI，不触发反爬拦截',
      enDesc: 'Reuse authenticated institutional session to extract links and download PDF/SI.',
      prompt: '请用 local-browser MCP 的 browser_tabs 检查我当前打开的文献页面，提取正文和 Supporting Information 下载链接并下载到当前工作区。'
    },
    {
      zhTitle: '3. 单次确定性调用网页版 Gemini 做交叉审稿 (0 DOM 污染)',
      enTitle: '3. 1-Call Deterministic Gemini Web Peer Review',
      zhDesc: '调用 browser_gemini_ask，跳过多步截图/点击，独立获取审稿或 Deep Research 建议',
      enDesc: 'Use browser_gemini_ask once with zero DOM snapshot pollution.',
      prompt: '请使用 local-browser MCP 的单次确定性工具 browser_gemini_ask（不要走 snapshot+click 循环），向已登录的网页版 Gemini 提交我当前工作区的核心设计做独立交叉审稿。'
    },
    {
      zhTitle: '4. 人工接管验证 / SSO 登录后继续自动化',
      enTitle: '4. Human-in-the-Loop Login / Verification Handoff',
      zhDesc: '遇到校内 SSO 或人机验证时调用 browser_wait_for_human 交由本人处理，绝不尝试绕过',
      enDesc: 'Pause cleanly with browser_wait_for_human for manual SSO or verification.',
      prompt: '请检查当前浏览器标签页，如果页面处于登录或人机验证状态，请立即调用 browser_wait_for_human 等待我手动完成后再继续后续提取。'
    },
    {
      zhTitle: '5. 全面诊断浏览器 CDP、安全白名单与多 Agent CLI',
      enTitle: '5. Full Doctor Check (Browser, Security Policy & CLIs)',
      zhDesc: '核验 Chrome/Edge 136+ 隔离配置、域名拦截策略及 codex/claude/dsh/agy/gemini 就绪状态',
      enDesc: 'Audit Chrome/Edge 136+ isolated profile, security policy, and local agent CLIs.',
      prompt: '请运行 local-browser-mcp doctor 并结合当前安全策略，帮我检查真实浏览器连接、隔离科研配置目录以及本机可调度的所有 Agent CLI 状态。'
    }
  ];

  let lang = 'zh';
  let lastGatewayState = null;

  const $ = id => document.getElementById(id);

  function showToast(msg, kind = 'ok') {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show ' + kind;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { el.className = 'toast'; }, 4200);
  }

  async function api(path, body = {}) {
    const resp = await window.sidecar.fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await resp.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { ok: false, error: text || ('HTTP ' + resp.status) }; }
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || ('HTTP ' + resp.status));
    }
    return data;
  }

  function sendToAgent(prompt) {
    const text = String(prompt || '').trim();
    if (!text) return;
    if (window.sidecar && window.sidecar.agent) {
      if (typeof window.sidecar.agent.sendMessage === 'function') {
        window.sidecar.agent.sendMessage(text);
        showToast(lang === 'zh' ? '已发送到当前 Antigravity 对话' : 'Sent to Antigravity chat', 'ok');
        return;
      }
      if (typeof window.sidecar.agent.startConversation === 'function') {
        window.sidecar.agent.startConversation(text);
        showToast(lang === 'zh' ? '已发起新对话' : 'Started conversation', 'ok');
        return;
      }
    }
    showToast(lang === 'zh' ? '当前环境不支持直接发送对话' : 'Agent bridge unavailable', 'warn');
  }

  function uriToLocalPath(uri) {
    let s = String(uri || '');
    if (s.startsWith('file:///')) {
      s = decodeURIComponent(s.slice(8));
      if (s.length >= 2 && s[1] === ':') {
        return s.split('/').join('\\\\');
      }
      return '/' + s;
    }
    return s;
  }

  async function initWorkspaceField() {
    if ($('gwWorkspace').value.trim()) return;
    try {
      if (window.sidecar && typeof window.sidecar.getWorkspaceUris === 'function') {
        const uris = await window.sidecar.getWorkspaceUris();
        if (Array.isArray(uris) && uris.length > 0) {
          $('gwWorkspace').value = uriToLocalPath(uris[0]);
        }
      }
    } catch {
      // ignore
    }
  }

  async function copyText(text) {
    const val = String(text ?? '');
    if (!val) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(val);
        showToast(lang === 'zh' ? '已复制到剪贴板' : 'Copied to clipboard', 'ok');
        return;
      }
    } catch {
      // Sandboxed webview iframe blocks navigator.clipboard; fall through cleanly
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) {
        showToast(lang === 'zh' ? '已复制到剪贴板' : 'Copied to clipboard', 'ok');
        return;
      }
    } catch {
      // Fall back to OS-native clipboard bridge
    }
    try {
      await api('/api/clipboard/copy', { text: val });
      showToast(lang === 'zh' ? '已复制到系统剪贴板' : 'Copied to OS clipboard', 'ok');
    } catch (err) {
      showToast((lang === 'zh' ? '复制失败: ' : 'Copy failed: ') + err.message, 'err');
    }
  }

  function makeKvRow(title, value, badgeText) {
    const row = document.createElement('div');
    row.className = 'kv-row';
    const left = document.createElement('div');
    left.className = 'kv-main';
    const t = document.createElement('div');
    t.className = 'kv-title';
    t.textContent = title;
    const sub = document.createElement('div');
    sub.className = 'kv-sub';
    sub.textContent = value;
    left.appendChild(t);
    left.appendChild(sub);
    row.appendChild(left);
    const right = document.createElement('div');
    right.className = 'row';
    if (badgeText) {
      const p = document.createElement('span');
      p.className = 'pill ok';
      p.textContent = badgeText;
      right.appendChild(p);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = I18N[lang].copy;
    btn.addEventListener('click', () => copyText(value));
    right.appendChild(btn);
    row.appendChild(right);
    return row;
  }

  function renderGatewayState(st) {
    lastGatewayState = st;
    const gb = $('gwBadge');
    if (st.online) {
      gb.textContent = 'ONLINE :' + st.port;
      gb.className = 'pill ok';
    } else {
      gb.textContent = 'OFFLINE :' + st.port;
      gb.className = 'pill warn';
    }

    const box = $('gwInfoBox');
    box.innerHTML = '';
    if (st.online) {
      const routes = (st.health && Array.isArray(st.health.routes)) ? st.health.routes.join(', ') : '/browser/mcp, /agent/mcp';
      box.appendChild(makeKvRow('Local Health', 'http://127.0.0.1:' + st.port + '/health (' + routes + ')', 'OK'));
      if (st.passcode) {
        box.appendChild(makeKvRow('OAuth Consent Passcode', st.passcode, 'SECRET'));
      }
    }

    const tb = $('tunnelBadge');
    const ep = $('tunnelEndpoints');
    ep.innerHTML = '';
    const tun = st.tunnel || {};
    if (tun.running && tun.publicUrl) {
      tb.textContent = (tun.provider || 'HTTPS').toUpperCase() + ' LIVE';
      tb.className = 'pill ok';
      const healthRoutes = (st.health && Array.isArray(st.health.routes))
        ? st.health.routes.filter(r => r !== '/mcp')
        : ['/agent/mcp', '/browser/mcp'];
      const labelMap = {
        '/agent/mcp': 'Local Agent Bridge (Files + CLI)',
        '/browser/mcp': 'Real Local Browser (CDP)',
        '/desktop/mcp': 'Omni Desktop Control (GUI + OCR)',
        '/gaussian/mcp': 'Gaussian 16 Quantum Chem MCP',
      };
      for (const r of healthRoutes) {
        ep.appendChild(makeKvRow(labelMap[r] || ('Upstream MCP ' + r), tun.publicUrl + r, r));
      }
    } else if (tun.running) {
      tb.textContent = 'CONNECTING...';
      tb.className = 'pill warn';
      const note = document.createElement('div');
      note.className = 'muted';
      note.textContent = lang === 'zh' ? '隧道正在协商公网 HTTPS 域名，请稍候点击刷新...' : 'Negotiating public HTTPS URL...';
      ep.appendChild(note);
    } else {
      tb.textContent = 'IDLE';
      tb.className = 'pill warn';
    }
  }

  async function refreshAll() {
    try {
      await initWorkspaceField();
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      const cdpPort = Number.parseInt($('cdpPort').value || '9222', 10) || 9222;
      const [h, gw, cdp, tools] = await Promise.all([
        api('/api/health'),
        api('/api/gateway/status', { port }),
        api('/api/browser/status', { port: cdpPort }),
        api('/api/tools/detect'),
      ]);
      $('healthBadge').textContent = 'v' + h.version;
      $('healthBadge').className = 'pill ok';
      renderGatewayState(gw);
      renderBrowserState(cdp);
      renderTools(tools.tools || []);
    } catch (err) {
      $('healthBadge').textContent = 'ERROR';
      $('healthBadge').className = 'pill err';
      showToast(err.message, 'err');
    }
  }

  function renderBrowserState(cdp) {
    const b = $('cdpBadge');
    const sum = $('cdpSummary');
    const wrap = $('cdpTabs');
    wrap.innerHTML = '';
    if (cdp.preferences && cdp.preferences.securityPolicy) {
      const sp = cdp.preferences.securityPolicy;
      if (sp.mode) {
        $('secMode').value = sp.mode;
        $('secBadge').textContent = sp.mode;
      }
      if (sp.writePolicy) $('secWritePolicy').value = sp.writePolicy;
    }
    if (!cdp.online) {
      b.textContent = 'OFFLINE :' + cdp.port;
      b.className = 'pill warn';
      sum.textContent = lang === 'zh'
        ? ('127.0.0.1:' + cdp.port + ' 未检测到 HTTP CDP 浏览器，可点击“启动隔离科研浏览器”一键拉起。')
        : ('No HTTP CDP browser detected on 127.0.0.1:' + cdp.port);
    } else {
      b.textContent = 'ONLINE :' + cdp.port;
      b.className = 'pill ok';
      sum.textContent = cdp.browser + ' · ' + cdp.tabs.length + (lang === 'zh' ? ' 个页面标签' : ' open tabs');
      for (const tab of cdp.tabs.slice(0, 8)) {
        wrap.appendChild(makeKvRow(tab.title || '(untitled)', tab.url, tab.isGemini ? 'GEMINI' : ''));
      }
    }
    if (Array.isArray(cdp.activePorts) && cdp.activePorts.length > 0) {
      for (const ap of cdp.activePorts) {
        wrap.appendChild(makeKvRow('Live ' + ap.channel.toUpperCase() + ' DevToolsActivePort', ap.wsUrl, 'WS :' + ap.port));
      }
    }
  }

  function renderTools(tools) {
    const grid = $('toolsGrid');
    grid.innerHTML = '';
    for (const t of tools) {
      const chip = document.createElement('div');
      chip.className = 'tool-chip';
      const left = document.createElement('div');
      left.className = 'kv-main';
      const title = document.createElement('div');
      title.className = 'kv-title';
      title.textContent = t.name;
      const sub = document.createElement('div');
      sub.className = 'kv-sub';
      sub.textContent = t.label;
      left.appendChild(title);
      left.appendChild(sub);
      const pill = document.createElement('span');
      pill.className = 'pill ' + (t.available ? 'ok' : 'warn');
      pill.textContent = t.available ? 'READY' : 'N/A';
      chip.appendChild(left);
      chip.appendChild(pill);
      grid.appendChild(chip);
    }
  }

  function renderWorkflows() {
    const wrap = $('wfList');
    wrap.innerHTML = '';
    for (const wf of WORKFLOWS) {
      const card = document.createElement('div');
      card.className = 'wf-card';
      const left = document.createElement('div');
      const t = document.createElement('div');
      t.className = 'kv-title';
      t.textContent = lang === 'zh' ? wf.zhTitle : wf.enTitle;
      const d = document.createElement('div');
      d.className = 'muted';
      d.textContent = lang === 'zh' ? wf.zhDesc : wf.enDesc;
      left.appendChild(t);
      left.appendChild(d);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'primary';
      btn.textContent = I18N[lang].sendChat;
      btn.addEventListener('click', () => sendToAgent(wf.prompt));
      card.appendChild(left);
      card.appendChild(btn);
      wrap.appendChild(card);
    }
  }

  function applyLang() {
    const dict = I18N[lang];
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const k = el.getAttribute('data-i18n');
      if (dict[k]) el.textContent = dict[k];
    });
    renderWorkflows();
  }

  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      const panel = $('panel-' + btn.dataset.tab);
      if (panel) panel.classList.add('active');
    });
  });

  $('langBtn').addEventListener('click', () => {
    lang = lang === 'zh' ? 'en' : 'zh';
    applyLang();
  });
  $('refreshBtn').addEventListener('click', () => { void refreshAll(); });

  $('startGwBtn').addEventListener('click', async () => {
    const btn = $('startGwBtn');
    btn.disabled = true;
    try {
      const oauthClients = [];
      if ($('ocGemini').checked) oauthClients.push('gemini');
      if ($('ocChatgpt').checked) oauthClients.push('chatgpt');
      if ($('ocClaude').checked) oauthClients.push('claude');
      const res = await api('/api/gateway/start', {
        workspace: $('gwWorkspace').value.trim(),
        port: Number.parseInt($('gwPort').value || '8768', 10),
        passcode: $('gwPasscode').value.trim(),
        oauthClients,
      });
      if (res.passcode && !$('gwPasscode').value.trim()) {
        $('gwPasscode').value = res.passcode;
      }
      showToast((lang === 'zh' ? 'OAuth 2.1 网关已启动 :' : 'Gateway live on :') + res.port, 'ok');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('stopGwBtn').addEventListener('click', async () => {
    try {
      await api('/api/gateway/stop');
      showToast(lang === 'zh' ? '网关已停止' : 'Gateway stopped', 'warn');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('startTunnelBtn').addEventListener('click', async () => {
    const btn = $('startTunnelBtn');
    btn.disabled = true;
    try {
      const res = await api('/api/tunnel/start', {
        provider: $('tunnelProvider').value,
        port: Number.parseInt($('gwPort').value || '8768', 10),
      });
      if (res.publicUrl) {
        showToast((lang === 'zh' ? '公网隧道已就绪: ' : 'Tunnel ready: ') + res.publicUrl, 'ok');
      } else {
        showToast(lang === 'zh' ? '隧道已启动，请稍候点刷新查看公网 URL' : 'Tunnel started, refresh shortly', 'warn');
      }
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('stopTunnelBtn').addEventListener('click', async () => {
    try {
      await api('/api/tunnel/stop');
      showToast(lang === 'zh' ? '公网隧道已关闭' : 'Tunnel stopped', 'warn');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('verifyTunnelBtn').addEventListener('click', async () => {
    const btn = $('verifyTunnelBtn');
    btn.disabled = true;
    try {
      const res = await api('/api/tunnel/verify', { port: Number.parseInt($('gwPort').value || '8768', 10) });
      $('verifyResult').textContent = res.readyForGemini
        ? ('[PASS] OAuth S256+DCR HTTP ' + res.metadataStatus + ' · /agent/mcp 401 Bearer OK — Ready for Gemini Developer Mode!')
        : ('[CHECK] metadata=' + res.metadataStatus + ' (' + (res.metadataError || 'ok') + '), mcp=' + res.mcpStatus + ' (' + (res.mcpError || 'ok') + ')');
      showToast(res.readyForGemini ? 'Public OAuth 2.1 verification passed!' : 'Public verification incomplete — wait 3-5s for TLS', res.readyForGemini ? 'ok' : 'warn');
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('autoConnectDevModeBtn').addEventListener('click', async () => {
    const btn = $('autoConnectDevModeBtn');
    const tun = (lastGatewayState && lastGatewayState.tunnel) || {};
    const mcpUrl = tun.agentMcpUrl || '';
    const passcode = $('gwPasscode').value.trim() || (lastGatewayState && lastGatewayState.passcode) || '';
    const appName = $('devAppName').value.trim();
    if (!mcpUrl) {
      showToast(lang === 'zh' ? '请先启动网关并确认公网 HTTPS 隧道在线' : 'Start gateway and public HTTPS tunnel first', 'warn');
      return;
    }
    btn.disabled = true;
    $('verifyResult').textContent = lang === 'zh' ? '正在执行全自动 CDP 接入（识别英文账号 → 填表 → 勾选 → OAuth 授权 → 保存）...' : 'Running deterministic CDP DevMode setup...';
    try {
      const res = await api('/api/devmode/connect', {
        port: Number.parseInt($('gwPort').value || '8768', 10),
        mcpUrl,
        passcode,
        appName,
      });
      const stepStr = Array.isArray(res.steps) ? res.steps.join(' -> ') : '';
      $('verifyResult').textContent = '[OK] App "' + res.appName + '" connected! Steps: ' + stepStr;
      showToast((lang === 'zh' ? '已一键接入 Gemini DevMode: ' : 'Connected Gemini DevMode: ') + res.appName, 'ok');
    } catch (err) {
      $('verifyResult').textContent = '[WARN] ' + err.message;
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('probeCdpBtn').addEventListener('click', async () => {
    try {
      const cdp = await api('/api/browser/status', { port: Number.parseInt($('cdpPort').value || '9222', 10) });
      renderBrowserState(cdp);
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('launchBrowserBtn').addEventListener('click', async () => {
    const btn = $('launchBrowserBtn');
    btn.disabled = true;
    try {
      await api('/api/browser/launch', {
        channel: $('cdpChannel').value,
        port: Number.parseInt($('cdpPort').value || '9222', 10),
        research: true,
        url: $('cdpUrl').value.trim(),
      });
      showToast(lang === 'zh' ? '隔离科研浏览器已启动' : 'Isolated research browser launched', 'ok');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('saveSecBtn').addEventListener('click', async () => {
    try {
      await api('/api/security/update', {
        mode: $('secMode').value,
        writePolicy: $('secWritePolicy').value,
      });
      $('secBadge').textContent = $('secMode').value;
      showToast(lang === 'zh' ? '最小权限安全策略已保存' : 'Security policy saved', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('detectToolsBtn').addEventListener('click', async () => {
    try {
      const res = await api('/api/tools/detect');
      renderTools(res.tools || []);
      showToast(lang === 'zh' ? '已刷新本地 Agent CLI 状态' : 'Rescanned local CLIs', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('askGeminiBtn').addEventListener('click', async () => {
    const prompt = $('askPrompt').value.trim();
    if (!prompt) return;
    const btn = $('askGeminiBtn');
    const out = $('askOutput');
    btn.disabled = true;
    out.style.display = 'block';
    out.textContent = lang === 'zh' ? '正在通过网页版 Gemini 单次查询（0 本地额度）...' : 'Querying Gemini Web...';
    try {
      const res = await api('/api/gemini/ask', { prompt, closeTab: true });
      const ans = res.result && (res.result.answer || res.result.text || JSON.stringify(res.result, null, 2));
      out.textContent = ans || '(empty response)';
      showToast(lang === 'zh' ? '已完成单次查询' : 'Query complete', 'ok');
    } catch (err) {
      out.textContent = 'ERROR: ' + err.message;
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  applyLang();
  void refreshAll();
})();
</script>
</body>
</html>`;
}

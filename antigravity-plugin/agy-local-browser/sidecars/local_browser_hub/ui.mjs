export function createSidecarHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Local Browser · MCP Gateway</title>
<style>
  :root {
    --lbm-bg: var(--background, #0d1117);
    --lbm-fg: var(--foreground, #e6edf3);
    --lbm-muted: color-mix(in srgb, var(--foreground, #e6edf3) 72%, transparent);
    --lbm-card: color-mix(in srgb, var(--foreground, #e6edf3) 4.5%, var(--background, #0d1117));
    --lbm-border: color-mix(in srgb, var(--foreground, #e6edf3) 15%, transparent);
    --lbm-input-bg: color-mix(in srgb, var(--foreground, #e6edf3) 8%, var(--background, #0d1117));
    --lbm-accent: #38bdf8;
    --lbm-accent-bg: rgba(56, 189, 248, 0.16);
    --lbm-ok: #34d399;
    --lbm-ok-solid: #059669;
    --lbm-ok-bg: rgba(52, 211, 153, 0.14);
    --lbm-warn: #fbbf24;
    --lbm-warn-bg: rgba(251, 191, 36, 0.14);
    --lbm-err: #f87171;
    --lbm-err-solid: #dc2626;
    --lbm-err-bg: rgba(248, 113, 113, 0.15);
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
  .app { padding: 10px 12px 18px; max-width: 100%; overflow-x: hidden; }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
    flex-wrap: wrap;
  }
  .title-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1 1 180px;
  }
  .title {
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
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
    flex-shrink: 0;
  }
  .pill.ok { background: var(--lbm-ok-bg); color: var(--lbm-ok); }
  .pill.warn { background: var(--lbm-warn-bg); color: var(--lbm-warn); }
  .pill.err { background: var(--lbm-err-bg); color: var(--lbm-err); }
  .pill.muted { background: var(--lbm-input-bg); color: var(--lbm-muted); }
  .header-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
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
    transition: border-color 0.15s, background 0.15s, opacity 0.15s, transform 0.08s;
    white-space: nowrap;
  }
  button:hover:not(:disabled) { border-color: var(--lbm-accent); }
  button:active:not(:disabled) { transform: translateY(0.5px); }
  button:disabled { opacity: 0.42; cursor: not-allowed; }
  button.primary {
    background: #0284c7;
    border-color: #38bdf8;
    color: #ffffff;
    font-weight: 600;
  }
  button.primary:hover:not(:disabled) { background: #0369a1; }
  button.power-on {
    background: var(--lbm-ok-solid);
    border-color: var(--lbm-ok);
    color: #ffffff;
    font-weight: 600;
  }
  button.power-on:hover:not(:disabled) { background: #047857; }
  button.power-off {
    background: var(--lbm-err-solid);
    border-color: var(--lbm-err);
    color: #ffffff;
    font-weight: 600;
  }
  button.power-off:hover:not(:disabled) { background: #b91c1c; }
  button.danger {
    background: var(--lbm-err-bg);
    border-color: var(--lbm-err);
    color: var(--lbm-err);
    font-weight: 600;
  }
  button.danger.armed {
    background: var(--lbm-err-solid);
    color: #ffffff;
    animation: pulse-ring 1s infinite;
  }
  button.toggle-on {
    background: var(--lbm-ok-bg);
    border-color: var(--lbm-ok);
    color: var(--lbm-ok);
    font-weight: 600;
    padding: 3px 9px;
    font-size: 11px;
  }
  button.toggle-off {
    background: var(--lbm-input-bg);
    border-color: var(--lbm-border);
    color: var(--lbm-muted);
    font-weight: 600;
    padding: 3px 9px;
    font-size: 11px;
  }
  button.sm { padding: 3px 8px; font-size: 11px; }
  @keyframes pulse-dot {
    0%, 100% { box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.55); }
    60% { box-shadow: 0 0 0 6px rgba(52, 211, 153, 0); }
  }
  @keyframes pulse-ring {
    0%, 100% { box-shadow: 0 0 0 0 rgba(248, 113, 113, 0.55); }
    60% { box-shadow: 0 0 0 5px rgba(248, 113, 113, 0); }
  }
  .status-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 7px;
    border: 1px solid var(--lbm-border);
    background: var(--lbm-input-bg);
    margin-bottom: 10px;
    flex-wrap: wrap;
  }
  .status-banner.live {
    border-color: rgba(52, 211, 153, 0.55);
    background: var(--lbm-ok-bg);
  }
  .status-banner.off {
    border-color: var(--lbm-border);
    background: var(--lbm-input-bg);
  }
  .status-banner.busy {
    border-color: rgba(251, 191, 36, 0.55);
    background: var(--lbm-warn-bg);
  }
  .status-banner.err {
    border-color: rgba(248, 113, 113, 0.65);
    background: var(--lbm-err-bg);
  }
  .status-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1 1 160px;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--lbm-muted);
  }
  .dot.live { background: var(--lbm-ok); animation: pulse-dot 2s infinite; }
  .dot.busy { background: var(--lbm-warn); }
  .dot.err { background: var(--lbm-err); }
  .status-text { font-size: 12px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .status-meta { font-size: 11px; color: var(--lbm-muted); }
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
  .input-row { display: flex; gap: 4px; align-items: center; }
  .input-row input { flex: 1; min-width: 0; }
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
    padding: 7px 8px;
    border-radius: 6px;
    border: 1px solid var(--lbm-border);
    margin-bottom: 6px;
    background: color-mix(in srgb, var(--lbm-bg) 55%, var(--lbm-card));
  }
  .kv-main { min-width: 0; flex: 1 1 120px; overflow: hidden; }
  .kv-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .kv-sub {
    font-size: 11px;
    color: var(--lbm-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  details.card > summary {
    list-style: none;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 600;
    font-size: 12.5px;
    user-select: none;
  }
  details.card > summary::-webkit-details-marker { display: none; }
  details.card[open] > summary { margin-bottom: 8px; }
  .audit-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 4px 6px;
    border-bottom: 1px dashed var(--lbm-border);
    font-size: 11px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  .audit-line:last-child { border-bottom: none; }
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
      <span class="title">Local Browser · MCP Gateway</span>
      <span id="healthBadge" class="pill">Loading...</span>
      <span id="sessionsPill" class="pill muted" style="display:none;">0 会话</span>
    </div>
    <div class="header-actions">
      <button id="killSwitchBtn" class="danger sm" type="button" data-i18n="killSwitch">紧急熔断</button>
      <button id="langBtn" class="sm" type="button">EN / 中文</button>
      <button id="refreshBtn" class="sm" type="button" data-i18n="refresh">刷新</button>
    </div>
  </div>

  <div id="toast" class="toast"></div>

  <div class="tabs">
    <button class="tab active" data-tab="gateway" data-i18n="tabGateway">多路由控制面</button>
    <button class="tab" data-tab="browser" data-i18n="tabBrowser">真实浏览器 CDP</button>
    <button class="tab" data-tab="agents" data-i18n="tabAgents">多 Agent CLI</button>
    <button class="tab" data-tab="workflows" data-i18n="tabWorkflows">快捷工作流</button>
  </div>

  <!-- TAB 1: Multi-Route Control Plane -->
  <section id="panel-gateway" class="panel active">
    <div class="card">
      <div class="card-head">
        <span data-i18n="gwTitle">OAuth 2.1 本地总控网关 (持久稳态)</span>
        <span id="gwSourceBadge" class="pill muted">STOPPED</span>
      </div>

      <div id="gwBanner" class="status-banner off">
        <div class="status-left">
          <span id="gwDot" class="dot"></span>
          <div style="min-width:0;">
            <div id="gwBannerText" class="status-text">已停止</div>
            <div id="gwBannerMeta" class="status-meta">127.0.0.1:8768 未监听</div>
          </div>
        </div>
        <div class="row">
          <button id="startGwBtn" class="power-on" type="button" data-i18n="startGw">开启网关</button>
          <button id="stopGwBtn" class="danger" type="button" data-i18n="stopGw" disabled>停止网关</button>
        </div>
      </div>

      <div class="grid">
        <div class="field full">
          <label data-i18n="workspaceLabel">沙盒锁定工作区目录 (--workspace)</label>
          <div class="input-row">
            <input id="gwWorkspace" placeholder="Enter local workspace directory">
            <button id="wsBrowseTopBtn" class="sm" type="button">浏览...</button>
          </div>
        </div>
        <div class="field">
          <label data-i18n="gwPort">本地回环端口 (127.0.0.1)</label>
          <input id="gwPort" type="number" min="1024" max="65535" value="8768">
        </div>
        <div class="field">
          <label data-i18n="gwPasscode">OAuth 本地口令 (留空沿用持久口令)</label>
          <div class="input-row">
            <input id="gwPasscode" type="password" autocomplete="off" placeholder="••••••••">
            <button id="toggleInputPassBtn" class="sm" type="button" data-i18n="show">显示</button>
          </div>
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

      <div id="gwSecretBox" style="margin-top:8px;"></div>

      <div id="workspaceMgrBox" class="kv-row" style="margin-top:6px; flex-wrap:wrap; display:none;">
        <div class="kv-main" style="flex:1 1 200px;">
          <div class="kv-title" data-i18n="wsRegistryTitle">多工作区热切换 (无需重启网关)</div>
          <div class="input-row" style="margin-top:4px;">
            <select id="wsSelect"></select>
            <button id="wsToggleAddBtn" class="sm" type="button">+ 新增</button>
            <button id="wsRemoveBtn" class="danger sm" type="button">删除</button>
          </div>
        </div>
        <div id="wsAddForm" class="grid" style="width:100%; margin-top:6px; display:none;">
          <div class="field">
            <label>工作区 ID (slug)</label>
            <input id="wsAddId" placeholder="calchem">
          </div>
          <div class="field">
            <label>权限档位</label>
            <select id="wsAddPolicy">
              <option value="full-cli">full-cli (读写+CLI)</option>
              <option value="code-edit">code-edit (仅读写代码)</option>
              <option value="read-only">read-only (只读巡检)</option>
            </select>
          </div>
          <div class="field full">
            <label>本地目录路径</label>
            <div class="input-row">
              <input id="wsAddPath" placeholder="E:\\YDW\\Trae_Gaussian">
              <button id="wsBrowseAddBtn" class="sm" type="button">浏览...</button>
              <button id="wsSaveBtn" class="primary sm" type="button">保存并切换</button>
            </div>
          </div>
        </div>
      </div>

      <div class="kv-row" style="margin-top:6px;">
        <div class="kv-main">
          <div class="kv-title" data-i18n="trustModeTitle">Gemini 权限弹窗优化 (信任工作区模式)</div>
          <div id="trustModeSub" class="kv-sub">开启后将工作区写/执行工具标记为非破坏性，配合 Gemini「始终允许」消除反复弹窗；本地路径与敏感文件沙盒仍 100% 生效</div>
        </div>
        <div class="row">
          <button id="trustModeBtn" class="toggle-off" type="button" disabled>严格模式</button>
        </div>
      </div>

      <div class="kv-row" style="margin-top:6px;">
        <div class="kv-main">
          <div class="kv-title" data-i18n="autostartTitle">Windows / 系统开机常驻自启 (无黑框)</div>
          <div id="autostartSub" class="kv-sub">正在检测自启状态...</div>
        </div>
        <div class="row">
          <button id="autostartToggleBtn" class="toggle-off" type="button" disabled>检测中...</button>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <span data-i18n="tunnelTitle">公网 HTTPS 隧道 &amp; 路由控制矩阵</span>
        <span id="tunnelBadge" class="pill muted">OFF</span>
      </div>

      <div id="tunnelBanner" class="status-banner off">
        <div class="status-left">
          <span id="tunnelDot" class="dot"></span>
          <div style="min-width:0;">
            <div id="tunnelBannerText" class="status-text">公网隧道未开启</div>
            <div id="tunnelBannerMeta" class="status-meta">推荐 Tailscale Funnel (--bg 后台常驻，重启不掉线)</div>
          </div>
        </div>
        <div class="row">
          <button id="startTunnelBtn" class="power-on" type="button" data-i18n="startTunnel">开启隧道</button>
          <button id="stopTunnelBtn" class="danger" type="button" data-i18n="stopTunnel" disabled>关闭隧道</button>
        </div>
      </div>

      <div class="row" style="margin-bottom:8px;">
        <select id="tunnelProvider" style="flex:1; min-width:140px;">
          <option value="tailscale">Tailscale Funnel (固定 *.ts.net · --bg 后台常驻)</option>
          <option value="cloudflared">Cloudflare Quick Tunnel (免域名 · --protocol http2)</option>
          <option value="cloudflared-named">Cloudflare Named Tunnel (自有域名 · Token)</option>
        </select>
        <button id="verifyTunnelBtn" type="button" data-i18n="verifyTunnel">公网 OAuth 自检</button>
      </div>
      <div id="cfNamedRow" class="grid" style="margin-bottom:8px; display:none;">
        <div class="field">
          <label>Cloudflare Tunnel Token</label>
          <input id="cfNamedToken" type="password" autocomplete="off" placeholder="eyJhIjoi...">
        </div>
        <div class="field">
          <label>自有公网 HTTPS 域名</label>
          <input id="cfNamedUrl" placeholder="https://mcp.yourdomain.com">
        </div>
      </div>

      <div id="routeMatrix"></div>

      <details id="mountMcpDrawer" style="margin-top:8px; border:1px dashed var(--lbm-border); border-radius:6px; padding:7px 8px;">
        <summary style="cursor:pointer; font-size:12px; font-weight:600; color:var(--lbm-accent);">+ 挂载任意第三方本地 stdio MCP 为公网 OAuth 路由 (热加载免重启)</summary>
        <div class="grid" style="margin-top:8px;">
          <div class="field">
            <label>路由短名 (暴露为 /&lt;slug&gt;/mcp)</label>
            <input id="upRouteSlug" placeholder="如 github / sqlite / custom">
          </div>
          <div class="field">
            <label>显示名称</label>
            <input id="upName" placeholder="如 GitHub MCP Server">
          </div>
          <div class="field">
            <label>启动命令 (command)</label>
            <input id="upCmd" placeholder="npx / python / uvx / node">
          </div>
          <div class="field">
            <label>命令参数 (空格分隔)</label>
            <input id="upArgs" placeholder="-y @modelcontextprotocol/server-github">
          </div>
        </div>
        <div class="row" style="margin-top:8px;">
          <button id="mountUpstreamBtn" class="primary sm" type="button">热挂载并写入 gateway.json</button>
        </div>
      </details>

      <div class="grid" style="margin-top:6px;">
        <div class="field full">
          <label data-i18n="appNameLabel">Gemini 自定义 App 名称 (防重名冲突，留空自动处理)</label>
          <div class="input-row">
            <input id="devAppName" placeholder="Local Agent Bridge">
            <button id="autoConnectDevModeBtn" class="primary" type="button" data-i18n="autoConnectDevMode">一键接入 Gemini DevMode</button>
          </div>
        </div>
      </div>
      <div id="verifyResult" class="muted" style="margin-top:6px;"></div>
    </div>

    <details id="sessionsDrawer" class="card">
      <summary>
        <span data-i18n="sessionsTitle">已配对云端会话 (输一次配对码 · 90天滑动续期)</span>
        <span id="sessionsDrawerCount" class="pill muted">0</span>
      </summary>
      <div class="row" style="margin-bottom:8px;">
        <button id="refreshSessionsBtn" class="sm" type="button" data-i18n="refresh">刷新</button>
        <button id="revokeAllBtn" class="danger sm" type="button" data-i18n="revokeAll">吊销全部会话</button>
        <button id="cleanAllClientsBtn" class="danger sm" type="button" data-i18n="cleanAllClients">清空并吊销全部客户端</button>
      </div>
      <div id="sessionsList" class="muted">展开后自动加载...</div>
    </details>

    <details id="notifierDrawer" class="card">
      <summary>
        <span data-i18n="notifierTitle">长任务完成主动推送 (飞书 / 钉钉 / 企微 / Telegram / 桌面弹窗)</span>
        <span id="notifierPill" class="pill muted">OFF</span>
      </summary>
      <div class="grid">
        <div class="field">
          <label>推送渠道</label>
          <select id="notifKind">
            <option value="feishu">飞书机器人 Webhook</option>
            <option value="dingtalk">钉钉机器人 Webhook</option>
            <option value="wecom">企业微信机器人 Webhook</option>
            <option value="telegram">Telegram Bot API</option>
            <option value="serverchan">Server酱 (ServerChan)</option>
            <option value="generic">自定义 JSON Webhook</option>
          </select>
        </div>
        <div class="field">
          <label>开关选项</label>
          <div class="row" style="padding-top:4px;">
            <label style="display:inline-flex;align-items:center;gap:4px;color:var(--lbm-fg);"><input id="notifEnabled" type="checkbox" style="width:auto;"> 启用推送</label>
            <label style="display:inline-flex;align-items:center;gap:4px;color:var(--lbm-fg);"><input id="notifToast" type="checkbox" style="width:auto;"> 本机弹窗</label>
          </div>
        </div>
        <div class="field full">
          <label>Webhook URL (默认掩码保护)</label>
          <input id="notifUrl" type="password" autocomplete="off" placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/...">
        </div>
      </div>
      <div class="row" style="margin-top:8px;">
        <button id="saveNotifBtn" class="primary sm" type="button">保存推送配置</button>
        <button id="testNotifBtn" class="sm" type="button">发送测试通知</button>
      </div>
    </details>

    <details id="auditDrawer" class="card">
      <summary>
        <span data-i18n="auditTitle">实时 MCP 调用审计流</span>
        <span id="auditDrawerCount" class="pill muted">0</span>
      </summary>
      <div class="row" style="margin-bottom:6px;">
        <button id="refreshAuditBtn" class="sm" type="button" data-i18n="refresh">刷新</button>
      </div>
      <div id="auditList" class="muted">展开后自动加载...</div>
    </details>

    <div class="card" id="compatibilityCard">
      <div class="card-head">
        <span>平台兼容性自检</span>
        <span id="compatibility443Badge" class="pill muted">443 端点未检查</span>
      </div>
      <div class="row" style="margin-bottom:6px;">
        <button id="compatibilityCheckBtn" class="primary sm" type="button">运行兼容性检查</button>
        <span id="compatibilitySummary" class="muted">检查 HTTPS、OAuth discovery、CIMD/DCR 和 issuer。</span>
      </div>
      <div id="compatibilityChecks" class="muted">尚未运行。</div>
      <div class="card-head" style="margin-top:12px;"><span>AI 平台接入卡片</span></div>
      <div id="platformCards" class="grid"></div>
      <div class="card-head" style="margin-top:12px;">
        <span>最近 OAuth 握手记录</span>
        <button id="oauthObservabilityBtn" class="sm" type="button">刷新</button>
      </div>
      <div id="oauthTimeline" class="muted">尚未加载。</div>
      <div id="passcodeHint" class="muted" style="margin-top:8px;"></div>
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
          <label data-i18n="channel">默认浏览器通道</label>
          <select id="cdpChannel"></select>
        </div>
        <div class="field">
          <label data-i18n="profileMode">Profile 模式</label>
          <select id="cdpProfileMode"></select>
        </div>
        <div class="field">
          <label data-i18n="profileDir">Profile 目录 (可选)</label>
          <input id="cdpProfile" placeholder="Default / Profile 1">
        </div>
        <div class="field full">
          <label data-i18n="customCdpUrl">自定义 CDP URL / WS 地址 (留空按通道自动发现)</label>
          <input id="cdpEndpointUrl" placeholder="ws://127.0.0.1:PORT/devtools/browser/...">
        </div>
        <div class="field full">
          <label data-i18n="startUrl">初始网址 (可选)</label>
          <input id="cdpUrl" placeholder="https://gemini.google.com/devmode">
        </div>
      </div>
      <div class="row" style="margin-top:8px;">
        <button id="saveBrowserPrefsBtn" class="primary" type="button" data-i18n="saveBrowserPrefs">保存默认浏览器</button>
        <button id="probeCdpBtn" type="button" data-i18n="probeCdp">探测标签页</button>
        <button id="launchBrowserBtn" type="button" data-i18n="launchResearch">启动隔离科研浏览器</button>
      </div>
      <div id="cdpPrefsSummary" class="muted" style="margin-top:6px;"></div>
      <div id="cdpSummary" class="muted" style="margin-top:4px;"></div>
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

  <!-- TAB 4: Workflows & Google Suite Adapters -->
  <section id="panel-workflows" class="panel">
    <div class="card">
      <div class="card-head">
        <span>Google 全家桶 + 站点只读适配器 (Drive / Colab / Flow / 学术)</span>
        <button id="refreshAdaptersBtn" class="sm" type="button">刷新</button>
      </div>
      <div id="adaptersList" class="muted">正在加载适配器...</div>
    </div>
    <div class="wf-grid" id="wfList"></div>
  </section>
</div>

<script src="/preload.js"></script>
<script>
(() => {
  const I18N = {
    zh: {
      refresh: '刷新',
      killSwitch: '紧急熔断',
      killConfirm: '确认熔断?',
      tabGateway: '多路由控制面',
      tabBrowser: '真实浏览器 CDP',
      tabAgents: '多 Agent CLI',
      tabWorkflows: '快捷工作流',
      gwTitle: 'OAuth 2.1 本地总控网关 (持久稳态)',
      workspaceLabel: '沙盒锁定工作区目录 (--workspace)',
      gwPort: '本地回环端口 (127.0.0.1)',
      gwPasscode: 'OAuth 本地口令 (留空沿用持久口令)',
      oauthClientsLabel: '放行的云端 AI OAuth 回调平台',
      startGw: '开启网关',
      restartGw: '重载配置',
      stopGw: '停止网关',
      tunnelTitle: '公网 HTTPS 隧道 & 路由控制矩阵',
      startTunnel: '开启隧道',
      stopTunnel: '关闭隧道',
      verifyTunnel: '公网 OAuth 自检',
      autoConnectDevMode: '一键接入 Gemini DevMode',
      appNameLabel: 'Gemini 自定义 App 名称 (防重名冲突，留空自动处理)',
      sessionsTitle: '已配对云端会话 (输一次配对码 · 90天滑动续期)',
      auditTitle: '实时 MCP 调用审计流',
      revokeAll: '吊销全部会话',
      cleanAllClients: '清空并吊销全部客户端',
      show: '显示',
      hide: '隐藏',
      rotate: '轮换口令',
      browserTitle: '本机真实 Chrome / Edge / Brave (CDP)',
      channel: '默认浏览器通道',
      profileMode: 'Profile 模式',
      profileDir: 'Profile 目录 (可选)',
      customCdpUrl: '自定义 CDP URL / WS 地址 (留空按通道自动发现)',
      saveBrowserPrefs: '保存默认浏览器',
      useAsDefault: '设为默认',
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
      killSwitch: 'Kill Switch',
      killConfirm: 'Confirm Kill?',
      tabGateway: 'Control Plane',
      tabBrowser: 'Real Browser CDP',
      tabAgents: 'Agent CLIs',
      tabWorkflows: 'Workflows',
      gwTitle: 'OAuth 2.1 Local Control Gateway (Persistent)',
      workspaceLabel: 'Confined Workspace Root (--workspace)',
      gwPort: 'Loopback Port (127.0.0.1)',
      gwPasscode: 'OAuth Passcode (reuses persisted secret if blank)',
      oauthClientsLabel: 'Allowed Cloud AI OAuth Platforms',
      startGw: 'Start Gateway',
      restartGw: 'Restart',
      stopGw: 'Stop Gateway',
      tunnelTitle: 'Public HTTPS Tunnel & Route Matrix',
      startTunnel: 'Start Tunnel',
      stopTunnel: 'Stop Tunnel',
      verifyTunnel: 'Verify Public OAuth',
      autoConnectDevMode: '1-Click Link Gemini DevMode',
      appNameLabel: 'Custom App Name in Gemini (auto-deduplicated if blank)',
      sessionsTitle: 'Paired Cloud Sessions (90d Sliding Refresh)',
      auditTitle: 'Live MCP Audit Stream',
      revokeAll: 'Revoke All Sessions',
      cleanAllClients: 'Clear All Clients & Tokens',
      show: 'Show',
      hide: 'Hide',
      rotate: 'Rotate',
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
    },
    {
      zhTitle: '6. 一键生成 Google Drive / Gem 四文档同步快照 (零弹窗只读)',
      enTitle: '6. Generate Google Drive / Gem 4-Doc Architecture Snapshot',
      zhDesc: '调用只读 local_context_snapshot 提炼当前项目骨架、Git 进展与任务状态，直接同步至 Google Drive / Gemini Gem',
      enDesc: 'Call read-only local_context_snapshot to sync local state into Google Drive Docs / Gem.',
      prompt: '请调用 local_context_snapshot 获取当前工作区的只读架构与状态压缩快照，帮我整理成可直接更新到 Google Drive《03_状态压缩快照》的 15 行精炼摘要。'
    }
  ];

  let lang = 'zh';
  let lastGatewayState = null;
  let revealPasscode = false;
  let gwTransition = null; // null | 'starting' | 'stopping'
  let tunnelTransition = null; // null | 'starting' | 'stopping'
  let killArmedTimer = null;

  const $ = id => document.getElementById(id);

  function fmtUptime(sec) {
    if (typeof sec !== 'number' || sec < 0) return '';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm ' + s + 's';
    return s + 's';
  }

  function showToast(msg, kind = 'ok') {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show ' + kind;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { el.className = 'toast'; }, 4500);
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
    } catch {}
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
    } catch {}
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
    btn.className = 'sm';
    btn.textContent = I18N[lang].copy;
    btn.addEventListener('click', () => copyText(value));
    right.appendChild(btn);
    row.appendChild(right);
    return row;
  }

  function renderGatewayState(st) {
    lastGatewayState = st;
    if (st.workspace && !$('gwWorkspace').value.trim()) {
      $('gwWorkspace').value = st.workspace;
    }

    // Sessions pill in header
    const sp = $('sessionsPill');
    if (typeof st.sessionsCount === 'number') {
      sp.style.display = 'inline-flex';
      sp.textContent = st.sessionsCount + (lang === 'zh' ? ' 活跃会话' : ' sessions');
      sp.className = 'pill ' + (st.sessionsCount > 0 ? 'ok' : 'muted');
    } else {
      sp.style.display = 'none';
    }

    // Gateway ON/OFF State Machine UI
    const banner = $('gwBanner');
    const dot = $('gwDot');
    const bText = $('gwBannerText');
    const bMeta = $('gwBannerMeta');
    const srcBadge = $('gwSourceBadge');
    const startBtn = $('startGwBtn');
    const stopBtn = $('stopGwBtn');

    if (gwTransition === 'starting') {
      banner.className = 'status-banner busy';
      dot.className = 'dot busy';
      bText.textContent = lang === 'zh' ? '正在启动网关并探活...' : 'Starting gateway...';
      bMeta.textContent = '127.0.0.1:' + st.port;
      srcBadge.textContent = 'STARTING';
      srcBadge.className = 'pill warn';
      startBtn.disabled = true;
      stopBtn.disabled = true;
      startBtn.textContent = lang === 'zh' ? '启动中...' : 'Starting...';
    } else if (gwTransition === 'stopping') {
      banner.className = 'status-banner busy';
      dot.className = 'dot busy';
      bText.textContent = lang === 'zh' ? '正在停止网关并校验端口释放...' : 'Stopping gateway...';
      bMeta.textContent = '127.0.0.1:' + st.port;
      srcBadge.textContent = 'STOPPING';
      srcBadge.className = 'pill warn';
      startBtn.disabled = true;
      stopBtn.disabled = true;
      stopBtn.textContent = lang === 'zh' ? '停止中...' : 'Stopping...';
    } else if (st.online) {
      const killed = Boolean(st.killSwitchActive);
      banner.className = 'status-banner ' + (killed ? 'err' : 'live');
      dot.className = 'dot ' + (killed ? 'err' : 'live');
      bText.textContent = killed
        ? (lang === 'zh' ? '已熔断 (所有公网路由已拦截)' : 'KILL SWITCH ACTIVE')
        : (lang === 'zh' ? ('运行中 · :' + st.port) : ('RUNNING · :' + st.port));
      const parts = [];
      if (st.pid) parts.push('PID ' + st.pid);
      if (typeof st.uptimeSec === 'number') parts.push((lang === 'zh' ? '已运行 ' : 'Up ') + fmtUptime(st.uptimeSec));
      parts.push(st.managed ? (lang === 'zh' ? 'Sidecar 托管' : 'Managed') : (lang === 'zh' ? '外部常驻进程' : 'External Daemon'));
      if (typeof st.activeTasks === 'number' || typeof st.queuedTasks === 'number') {
        parts.push((lang === 'zh' ? '任务 ' : 'Tasks ') + (st.activeTasks || 0) + ' 跑 / ' + (st.queuedTasks || 0) + ' 排 (上限 ' + (st.maxConcurrentHeavy || 2) + ')');
      }
      bMeta.textContent = parts.join(' · ');
      srcBadge.textContent = killed ? 'LOCKED' : ('ONLINE :' + st.port);
      srcBadge.className = 'pill ' + (killed ? 'err' : 'ok');

      startBtn.disabled = false;
      startBtn.className = 'sm';
      startBtn.textContent = I18N[lang].restartGw;
      stopBtn.disabled = false;
      stopBtn.className = 'power-off';
      stopBtn.textContent = I18N[lang].stopGw;
    } else {
      banner.className = 'status-banner off';
      dot.className = 'dot';
      bText.textContent = lang === 'zh' ? '已停止' : 'STOPPED';
      bMeta.textContent = '127.0.0.1:' + st.port + (lang === 'zh' ? ' 未监听 · 点击右侧按钮开启' : ' offline');
      srcBadge.textContent = 'OFFLINE';
      srcBadge.className = 'pill muted';

      startBtn.disabled = false;
      startBtn.className = 'power-on';
      startBtn.textContent = I18N[lang].startGw;
      stopBtn.disabled = true;
      stopBtn.className = 'danger';
      stopBtn.textContent = I18N[lang].stopGw;
    }

    // Masked Passcode Secret Row
    const secBox = $('gwSecretBox');
    secBox.innerHTML = '';
    if (st.passcode) {
      const row = document.createElement('div');
      row.className = 'kv-row';
      const left = document.createElement('div');
      left.className = 'kv-main';
      const t = document.createElement('div');
      t.className = 'kv-title';
      t.textContent = lang === 'zh' ? 'OAuth 配对口令 (默认脱敏防截屏泄露)' : 'OAuth Consent Passcode (Masked)';
      const sub = document.createElement('div');
      sub.className = 'kv-sub';
      sub.textContent = revealPasscode ? st.passcode : '••••••••••••';
      left.appendChild(t);
      left.appendChild(sub);
      row.appendChild(left);

      const right = document.createElement('div');
      right.className = 'row';
      const eyeBtn = document.createElement('button');
      eyeBtn.type = 'button';
      eyeBtn.className = 'sm';
      eyeBtn.textContent = revealPasscode ? I18N[lang].hide : I18N[lang].show;
      eyeBtn.addEventListener('click', () => {
        revealPasscode = !revealPasscode;
        renderGatewayState(lastGatewayState);
      });
      const cpBtn = document.createElement('button');
      cpBtn.type = 'button';
      cpBtn.className = 'sm';
      cpBtn.textContent = I18N[lang].copy;
      cpBtn.addEventListener('click', () => copyText(st.passcode));
      right.appendChild(eyeBtn);
      right.appendChild(cpBtn);

      if (st.canAdminControl) {
        const rotBtn = document.createElement('button');
        rotBtn.type = 'button';
        rotBtn.className = 'danger sm';
        rotBtn.textContent = I18N[lang].rotate;
        rotBtn.addEventListener('click', async () => {
          rotBtn.disabled = true;
          try {
            const r = await api('/api/gateway/rotate-passcode', {
              port: st.port,
              revokeExisting: true,
              clearClients: false,
            });
            showToast(lang === 'zh' ? '已生成新口令并吊销全部旧 Token' : 'Passcode rotated & old tokens revoked', 'ok');
            if (r.passcode) {
              $('gwPasscode').value = '';
            }
            await refreshGatewayOnly();
          } catch (err) {
            showToast(err.message, 'err');
          } finally {
            rotBtn.disabled = false;
          }
        });
        right.appendChild(rotBtn);
      }
      row.appendChild(right);
      secBox.appendChild(row);
    }

    // Tunnel ON/OFF State Machine UI
    const tun = st.tunnel || {};
    const tBanner = $('tunnelBanner');
    const tDot = $('tunnelDot');
    const tText = $('tunnelBannerText');
    const tMeta = $('tunnelBannerMeta');
    const tb = $('tunnelBadge');
    const tStartBtn = $('startTunnelBtn');
    const tStopBtn = $('stopTunnelBtn');

    if (tunnelTransition === 'starting') {
      tBanner.className = 'status-banner busy';
      tDot.className = 'dot busy';
      tText.textContent = lang === 'zh' ? '正在开启公网隧道...' : 'Starting tunnel...';
      tMeta.textContent = $('tunnelProvider').value;
      tb.textContent = 'STARTING';
      tb.className = 'pill warn';
      tStartBtn.disabled = true;
      tStopBtn.disabled = true;
      tStartBtn.textContent = lang === 'zh' ? '开启中...' : 'Starting...';
    } else if (tunnelTransition === 'stopping') {
      tBanner.className = 'status-banner busy';
      tDot.className = 'dot busy';
      tText.textContent = lang === 'zh' ? '正在关闭公网隧道并校验...' : 'Stopping tunnel...';
      tMeta.textContent = tun.publicUrl || '';
      tb.textContent = 'STOPPING';
      tb.className = 'pill warn';
      tStartBtn.disabled = true;
      tStopBtn.disabled = true;
      tStopBtn.textContent = lang === 'zh' ? '关闭中...' : 'Stopping...';
    } else if (tun.running && tun.publicUrl) {
      tBanner.className = 'status-banner live';
      tDot.className = 'dot live';
      tText.textContent = (tun.provider || 'HTTPS').toUpperCase() + (tun.persistentBg ? ' · 后台常驻运行中' : ' · 运行中');
      tMeta.textContent = tun.publicUrl + (st.online ? '' : (lang === 'zh' ? '  (⚠ 本地网关未启动)' : ' (Local gateway offline)'));
      tb.textContent = 'LIVE';
      tb.className = 'pill ok';
      if (tun.provider === 'tailscale' || tun.provider === 'cloudflared') {
        $('tunnelProvider').value = tun.provider;
      }
      tStartBtn.disabled = true;
      tStartBtn.className = 'sm';
      tStartBtn.textContent = I18N[lang].startTunnel;
      tStopBtn.disabled = false;
      tStopBtn.className = 'power-off';
      tStopBtn.textContent = I18N[lang].stopTunnel;
    } else {
      tBanner.className = 'status-banner off';
      tDot.className = 'dot';
      tText.textContent = lang === 'zh' ? '公网隧道未开启' : 'TUNNEL OFF';
      tMeta.textContent = lang === 'zh' ? '开启后手机/网页端 Gemini 即可通过公网 HTTPS 连接本机' : 'Start tunnel for remote Gemini/ChatGPT/Claude access';
      tb.textContent = 'OFF';
      tb.className = 'pill muted';
      tStartBtn.disabled = false;
      tStartBtn.className = 'power-on';
      tStartBtn.textContent = I18N[lang].startTunnel;
      tStopBtn.disabled = true;
      tStopBtn.className = 'danger';
      tStopBtn.textContent = I18N[lang].stopTunnel;
    }

    // Trust Mode (toolAnnotationMode) & Notifier status sync
    const tmBtn = $('trustModeBtn');
    if (st.online && st.canAdminControl) {
      const isTrusted = st.toolAnnotationMode === 'trusted';
      tmBtn.disabled = false;
      tmBtn.className = isTrusted ? 'toggle-on' : 'toggle-off';
      tmBtn.textContent = isTrusted
        ? (lang === 'zh' ? '信任模式 (免频繁弹窗)' : 'Trusted Mode ON')
        : (lang === 'zh' ? '严格模式 (逐次弹窗)' : 'Strict Mode');
    } else {
      tmBtn.disabled = true;
      tmBtn.className = 'toggle-off';
    }
    if (st.notifier) {
      const np = $('notifierPill');
      np.textContent = st.notifier.enabled ? ((st.notifier.webhookKind || 'ON').toUpperCase()) : 'OFF';
      np.className = 'pill ' + (st.notifier.enabled ? 'ok' : 'muted');
      if (!$('notifUrl').value && st.notifier.webhookUrl) $('notifUrl').value = st.notifier.webhookUrl;
      if (st.notifier.webhookKind) $('notifKind').value = st.notifier.webhookKind;
      $('notifEnabled').checked = Boolean(st.notifier.enabled);
      $('notifToast').checked = Boolean(st.notifier.desktopToast);
    }

    // Multi-Workspace Hot Switcher
    const wsBox = $('workspaceMgrBox');
    const wsSel = $('wsSelect');
    const wsList = Array.isArray(st.workspaces) ? st.workspaces : [];
    if (st.online && st.canAdminControl && wsList.length > 0) {
      wsBox.style.display = 'flex';
      wsSel.innerHTML = '';
      for (const w of wsList) {
        const opt = document.createElement('option');
        opt.value = w.id;
        opt.textContent = w.id + ' [' + w.policy + '] — ' + w.path;
        if (w.active || w.id === st.activeWorkspaceId) opt.selected = true;
        wsSel.appendChild(opt);
      }
      $('wsRemoveBtn').disabled = wsList.length <= 1;
    } else {
      wsBox.style.display = 'none';
    }

    // Unified Route Control Matrix
    renderRouteMatrix(st);
  }

  function renderRouteMatrix(st) {
    const wrap = $('routeMatrix');
    wrap.innerHTML = '';
    const tun = st.tunnel || {};
    const labelMap = {
      '/agent/mcp': 'Local Agent Bridge (Files + CLI)',
      '/browser/mcp': 'Real Local Browser (CDP)',
      '/desktop/mcp': 'Omni Desktop Control (GUI + OCR)',
      '/gaussian/mcp': 'Gaussian 16 Quantum Chem MCP',
    };

    const routeList = Array.isArray(st.routes) && st.routes.length > 0
      ? st.routes
      : ((st.health && Array.isArray(st.health.routes))
          ? st.health.routes.filter(r => r !== '/mcp').map(r => ({
              route: r,
              label: labelMap[r] || ('Upstream MCP ' + r),
              enabled: true,
              leaseExpiresAt: null,
              requestCount: 0,
              errorCount: 0,
              lastLatencyMs: null,
            }))
          : []);

    if (routeList.length === 0) {
      const note = document.createElement('div');
      note.className = 'muted';
      note.textContent = lang === 'zh'
        ? '网关启动后将在此显示所有 MCP 路由的实时健康状态与热开关。'
        : 'Start the gateway to inspect and toggle mounted MCP routes.';
      wrap.appendChild(note);
      return;
    }

    for (const r of routeList) {
      const row = document.createElement('div');
      row.className = 'kv-row';
      const left = document.createElement('div');
      left.className = 'kv-main';

      const title = document.createElement('div');
      title.className = 'kv-title';
      const rDot = document.createElement('span');
      const isDegraded = r.upstreamStatus === 'degraded';
      rDot.className = 'dot ' + (!r.enabled ? '' : (isDegraded ? 'err' : 'live'));
      title.appendChild(rDot);
      const tSpan = document.createElement('span');
      tSpan.textContent = r.label || labelMap[r.route] || r.route;
      title.appendChild(tSpan);

      if (r.leaseExpiresAt && r.enabled) {
        const remMin = Math.max(1, Math.ceil((r.leaseExpiresAt - Date.now()) / 60000));
        const lp = document.createElement('span');
        lp.className = 'pill warn';
        lp.textContent = (lang === 'zh' ? '租约剩 ' : 'Lease ') + remMin + 'm';
        title.appendChild(lp);
      }
      if (isDegraded) {
        const dp = document.createElement('span');
        dp.className = 'pill err';
        dp.textContent = 'DEGRADED';
        title.appendChild(dp);
      }

      const sub = document.createElement('div');
      sub.className = 'kv-sub';
      const fullUrl = tun.publicUrl ? (tun.publicUrl + r.route) : ('http://127.0.0.1:' + st.port + r.route);
      const metrics = [];
      if (r.requestCount > 0) metrics.push(r.requestCount + ' req');
      if (typeof r.lastLatencyMs === 'number') metrics.push(r.lastLatencyMs + 'ms');
      sub.textContent = fullUrl + (metrics.length ? ('  ·  ' + metrics.join(' / ')) : '');

      left.appendChild(title);
      left.appendChild(sub);
      row.appendChild(left);

      const right = document.createElement('div');
      right.className = 'row';

      if (st.canAdminControl) {
        const togBtn = document.createElement('button');
        togBtn.type = 'button';
        togBtn.className = r.enabled ? 'toggle-on' : 'toggle-off';
        togBtn.textContent = r.enabled ? (lang === 'zh' ? '已开启' : 'ON') : (lang === 'zh' ? '已关闭' : 'OFF');
        togBtn.addEventListener('click', async () => {
          togBtn.disabled = true;
          try {
            await api('/api/gateway/route/toggle', { port: st.port, route: r.route, enabled: !r.enabled });
            showToast(r.route + (r.enabled ? ' 已关闭' : ' 已开启'), r.enabled ? 'warn' : 'ok');
            await refreshGatewayOnly();
          } catch (err) {
            showToast(err.message, 'err');
          } finally {
            togBtn.disabled = false;
          }
        });
        right.appendChild(togBtn);

        if (r.route === '/desktop/mcp') {
          const leaseBtn = document.createElement('button');
          leaseBtn.type = 'button';
          leaseBtn.className = 'sm';
          leaseBtn.textContent = lang === 'zh' ? '30m租约' : '30m';
          leaseBtn.title = lang === 'zh' ? '临时开启 30 分钟后自动关闭' : 'Enable for 30 minutes then auto-close';
          leaseBtn.addEventListener('click', async () => {
            leaseBtn.disabled = true;
            try {
              await api('/api/gateway/route/toggle', { port: st.port, route: r.route, enabled: true, leaseMinutes: 30 });
              showToast('/desktop/mcp 已开启 30 分钟限时租约', 'ok');
              await refreshGatewayOnly();
            } catch (err) {
              showToast(err.message, 'err');
            } finally {
              leaseBtn.disabled = false;
            }
          });
          right.appendChild(leaseBtn);
        }

        if (isDegraded) {
          const rsBtn = document.createElement('button');
          rsBtn.type = 'button';
          rsBtn.className = 'sm';
          rsBtn.textContent = lang === 'zh' ? '重启' : 'Restart';
          rsBtn.addEventListener('click', async () => {
            rsBtn.disabled = true;
            try {
              await api('/api/gateway/upstream/restart', { port: st.port, route: r.route });
              showToast(r.route + ' 已重新拉起', 'ok');
              await refreshGatewayOnly();
            } catch (err) {
              showToast(err.message, 'err');
            } finally {
              rsBtn.disabled = false;
            }
          });
          right.appendChild(rsBtn);
        }
        if (r.kind === 'upstream') {
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'danger sm';
          rmBtn.textContent = lang === 'zh' ? '卸载' : 'Remove';
          rmBtn.addEventListener('click', async () => {
            rmBtn.disabled = true;
            try {
              await api('/api/gateway/upstream/remove', { port: st.port, route: r.route });
              showToast(r.route + ' 已热卸载', 'warn');
              await refreshGatewayOnly();
            } catch (err) {
              showToast(err.message, 'err');
            } finally {
              rmBtn.disabled = false;
            }
          });
          right.appendChild(rmBtn);
        }
      }

      const cpBtn = document.createElement('button');
      cpBtn.type = 'button';
      cpBtn.className = 'sm';
      cpBtn.textContent = I18N[lang].copy;
      cpBtn.addEventListener('click', () => copyText(fullUrl));
      right.appendChild(cpBtn);

      row.appendChild(right);
      wrap.appendChild(row);
    }
  }

  async function refreshSessions() {
    const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
    const listEl = $('sessionsList');
    try {
      const res = await api('/api/gateway/sessions', { port });
      const sessions = res.sessions || [];
      $('sessionsDrawerCount').textContent = String(sessions.length);
      if (!res.available) {
        listEl.textContent = lang === 'zh' ? '网关未运行或为旧版本，重启网关后即可管理已配对会话。' : 'Gateway admin API unavailable.';
        return;
      }
      if (sessions.length === 0) {
        listEl.textContent = lang === 'zh' ? '暂无已配对云端客户端。' : 'No paired cloud clients.';
        return;
      }
      listEl.innerHTML = '';
      for (const s of sessions) {
        const row = document.createElement('div');
        row.className = 'kv-row';
        const left = document.createElement('div');
        left.className = 'kv-main';
        const t = document.createElement('div');
        t.className = 'kv-title';
        t.textContent = (s.clientName || 'MCP Client') + ' (' + String(s.clientId || '').slice(0, 14) + '…)';
        const sub = document.createElement('div');
        sub.className = 'kv-sub';
        const lastDate = s.lastUsedAt ? new Date(s.lastUsedAt * 1000).toLocaleString() : '-';
        sub.textContent = (s.hasActiveRefreshToken ? 'ACTIVE' : 'EXPIRED') + ' · ' + lastDate;
        left.appendChild(t);
        left.appendChild(sub);
        row.appendChild(left);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'danger sm';
        btn.textContent = lang === 'zh' ? '吊销' : 'Revoke';
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await api('/api/gateway/revoke', { port, clientId: s.clientId });
            showToast(lang === 'zh' ? '已吊销该客户端会话' : 'Client revoked', 'warn');
            await refreshSessions();
            await refreshGatewayOnly();
          } catch (err) {
            showToast(err.message, 'err');
          } finally {
            btn.disabled = false;
          }
        });
        row.appendChild(btn);
        listEl.appendChild(row);
      }
    } catch (err) {
      listEl.textContent = err.message;
    }
  }

  async function refreshAudit() {
    const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
    const listEl = $('auditList');
    try {
      const res = await api('/api/gateway/audit', { port, limit: 30 });
      const events = res.events || [];
      $('auditDrawerCount').textContent = String(events.length);
      if (!res.available) {
        listEl.textContent = lang === 'zh' ? '网关未运行或为旧版本。' : 'Gateway admin API unavailable.';
        return;
      }
      if (events.length === 0) {
        listEl.textContent = lang === 'zh' ? '暂无最近调用记录。' : 'No recent audit events.';
        return;
      }
      listEl.innerHTML = '';
      for (const ev of events) {
        const line = document.createElement('div');
        line.className = 'audit-line';
        const left = document.createElement('span');
        const hhmmss = String(ev.ts || '').slice(11, 19);
        const what = ev.toolName || ev.rpcMethod || ev.method;
        left.textContent = hhmmss + ' ' + ev.route + ' · ' + what;
        const right = document.createElement('span');
        right.className = 'pill ' + (ev.outcome === 'ok' || ev.outcome === 'admin' ? 'ok' : (ev.outcome === 'route_disabled' ? 'warn' : 'err'));
        right.textContent = ev.status + ' · ' + ev.durationMs + 'ms';
        line.appendChild(left);
        line.appendChild(right);
        listEl.appendChild(line);
      }
    } catch (err) {
      listEl.textContent = err.message;
    }
  }

  function renderCompatibilityChecks(result) {
    const checksEl = $('compatibilityChecks');
    const checks = Array.isArray(result.checks) ? result.checks : [];
    $('compatibilitySummary').textContent = (result.overallStatus || 'fail').toUpperCase() + ' · ' + (result.publicUrl || '未配置公网 URL');
    checksEl.innerHTML = '';
    if (checks.length === 0) {
      checksEl.textContent = '暂无检查结果。';
    } else {
      for (const check of checks) {
        const row = document.createElement('div');
        row.className = 'audit-line';
        const left = document.createElement('span');
        left.textContent = check.label + ' · ' + check.detail;
        const pill = document.createElement('span');
        pill.className = 'pill ' + (check.status === 'pass' ? 'ok' : (check.status === 'warn' ? 'warn' : 'err'));
        pill.textContent = check.status.toUpperCase();
        row.appendChild(left);
        row.appendChild(pill);
        checksEl.appendChild(row);
      }
    }
    const httpsCheck = checks.find(check => check.id === 'https-port');
    const badge = $('compatibility443Badge');
    badge.textContent = httpsCheck?.status === 'pass' ? '443 端点健康' : (httpsCheck?.status === 'warn' ? '非标准端口' : '443 端点异常');
    badge.className = 'pill ' + (httpsCheck?.status === 'pass' ? 'ok' : (httpsCheck?.status === 'warn' ? 'warn' : 'err'));
    const cards = Array.isArray(result.cards) ? result.cards : [];
    const cardsEl = $('platformCards');
    cardsEl.innerHTML = '';
    for (const card of cards) {
      const wrap = document.createElement('div');
      wrap.className = 'kv-row';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'stretch';
      const title = document.createElement('div');
      title.className = 'kv-title';
      title.textContent = card.platform;
      const meta = document.createElement('div');
      meta.className = 'kv-sub';
      meta.textContent = card.authMode + ' · scopes: ' + card.scopes;
      const url = document.createElement('div');
      url.className = 'muted';
      url.textContent = card.url;
      const note = document.createElement('div');
      note.className = 'muted';
      note.textContent = card.note;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'sm';
      copy.textContent = '复制 URL';
      copy.addEventListener('click', async () => {
        try { await api('/api/clipboard/copy', { text: card.url }); showToast('已复制接入 URL', 'ok'); } catch (err) { showToast(err.message, 'err'); }
      });
      wrap.appendChild(title); wrap.appendChild(meta); wrap.appendChild(url); wrap.appendChild(note); wrap.appendChild(copy);
      cardsEl.appendChild(wrap);
    }
  }

  async function refreshCompatibility() {
    const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
    try {
      renderCompatibilityChecks(await api('/api/compatibility/check', { port }));
    } catch (err) {
      $('compatibilitySummary').textContent = err.message;
      $('compatibility443Badge').textContent = '检查失败';
      $('compatibility443Badge').className = 'pill err';
    }
  }

  async function refreshOauthObservability() {
    const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
    const timeline = $('oauthTimeline');
    try {
      const res = await api('/api/observability/oauth', { port });
      const events = Array.isArray(res.recentEvents) ? res.recentEvents : [];
      timeline.innerHTML = '';
      if (events.length === 0) timeline.textContent = '暂无最近 OAuth / discovery / MCP 记录。';
      for (const event of events) {
        const row = document.createElement('div');
        row.className = 'audit-line';
        const time = event.ts ? new Date(event.ts).toLocaleString() : '-';
        row.textContent = time + ' · ' + event.method + ' ' + event.route + ' · HTTP ' + (event.status ?? '-');
        timeline.appendChild(row);
      }
      $('passcodeHint').textContent = res.passcodeHint || '';
    } catch (err) {
      timeline.textContent = err.message;
      $('passcodeHint').textContent = '';
    }
  }

  async function refreshGatewayOnly() {
    if (gwTransition || tunnelTransition) return;
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      const gw = await api('/api/gateway/status', { port });
      renderGatewayState(gw);
      if ($('sessionsDrawer').open) void refreshSessions();
      if ($('auditDrawer').open) void refreshAudit();
    } catch {
      // silent during background heartbeat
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
      if ($('sessionsDrawer').open) void refreshSessions();
      if ($('auditDrawer').open) void refreshAudit();
    } catch (err) {
      $('healthBadge').textContent = 'ERROR';
      $('healthBadge').className = 'pill err';
      showToast(err.message, 'err');
    }
  }

  function syncSelectOptions(sel, values, selected) {
    if (!sel || !Array.isArray(values) || values.length === 0) return;
    const prev = sel.value;
    const key = values.join('|');
    if (sel.dataset.optsKey !== key) {
      sel.innerHTML = '';
      for (const v of values) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = v;
        sel.appendChild(opt);
      }
      sel.dataset.optsKey = key;
    }
    const target = selected && values.includes(selected) ? selected : (values.includes(prev) ? prev : values[0]);
    if (target) sel.value = target;
  }

  function renderBrowserState(cdp) {
    const b = $('cdpBadge');
    const sum = $('cdpSummary');
    const prefsSum = $('cdpPrefsSummary');
    const wrap = $('cdpTabs');
    wrap.innerHTML = '';
    const prefs = cdp.preferences || {};
    syncSelectOptions($('cdpChannel'), cdp.supportedChannels || [], prefs.preferredChannel);
    syncSelectOptions($('cdpProfileMode'), cdp.supportedProfileModes || [], prefs.profileMode);
    if (document.activeElement !== $('cdpProfile')) {
      $('cdpProfile').value = prefs.preferredProfile || '';
    }
    if (document.activeElement !== $('cdpEndpointUrl')) {
      $('cdpEndpointUrl').value = prefs.cdpUrl || '';
    }
    if (prefsSum) {
      const ch = prefs.preferredChannel || 'auto';
      const pm = prefs.profileMode || 'research';
      const pf = prefs.preferredProfile ? (' · profile=' + prefs.preferredProfile) : '';
      const ep = prefs.cdpUrl ? (' · cdpUrl=' + prefs.cdpUrl) : '';
      prefsSum.textContent = (lang === 'zh' ? '已保存默认配置：' : 'Saved defaults: ') + ch + ' · ' + pm + pf + ep;
    }
    const sp = prefs.security || prefs.securityPolicy;
    if (sp) {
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
        ? ('127.0.0.1:' + cdp.port + ' 未检测到 HTTP CDP 浏览器，可点下方 Live 实例“设为默认”或“启动隔离科研浏览器”。')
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
        const isDefault = prefs.cdpUrl === ap.wsUrl || (!prefs.cdpUrl && prefs.preferredChannel === ap.channel);
        const row = makeKvRow(
          'Live ' + ap.channel.toUpperCase() + ' DevToolsActivePort',
          ap.wsUrl,
          isDefault ? (lang === 'zh' ? '默认 · WS :' + ap.port : 'DEFAULT · WS :' + ap.port) : ('WS :' + ap.port)
        );
        const right = row.querySelector('.row');
        if (right) {
          const useBtn = document.createElement('button');
          useBtn.type = 'button';
          useBtn.className = isDefault ? 'sm' : 'sm primary';
          useBtn.textContent = isDefault
            ? (lang === 'zh' ? '已设为默认' : 'Default')
            : (I18N[lang].useAsDefault || 'Use as Default');
          useBtn.disabled = isDefault;
          useBtn.addEventListener('click', async () => {
            try {
              $('cdpChannel').value = ap.channel;
              $('cdpProfileMode').value = 'attach';
              $('cdpEndpointUrl').value = ap.wsUrl;
              $('cdpPort').value = String(ap.port);
              const res = await api('/api/browser/preferences', {
                channel: ap.channel,
                profileMode: 'attach',
                cdpUrl: ap.wsUrl,
              });
              showToast(lang === 'zh' ? ('已将 ' + ap.channel.toUpperCase() + ' (:' + ap.port + ') 设为默认') : ('Set ' + ap.channel.toUpperCase() + ' as default'), 'ok');
              renderBrowserState({ ...cdp, preferences: res.preferences });
            } catch (err) {
              showToast(err.message, 'err');
            }
          });
          right.insertBefore(useBtn, right.firstChild);
        }
        wrap.appendChild(row);
      }
    }
  }

  function renderTools(tools) {
    const grid = $('toolsGrid');
    grid.innerHTML = '';
    for (const t of tools) {
      const chip = document.createElement('div');
      chip.className = 'tool-chip';
      if (t.path) chip.title = t.path;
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
    if (lastGatewayState) renderGatewayState(lastGatewayState);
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

  $('toggleInputPassBtn').addEventListener('click', () => {
    const inp = $('gwPasscode');
    const isHidden = inp.type === 'password';
    inp.type = isHidden ? 'text' : 'password';
    $('toggleInputPassBtn').textContent = isHidden ? I18N[lang].hide : I18N[lang].show;
  });

  $('sessionsDrawer').addEventListener('toggle', () => {
    if ($('sessionsDrawer').open) void refreshSessions();
  });
  $('auditDrawer').addEventListener('toggle', () => {
    if ($('auditDrawer').open) void refreshAudit();
  });
  $('refreshSessionsBtn').addEventListener('click', () => { void refreshSessions(); });
  $('refreshAuditBtn').addEventListener('click', () => { void refreshAudit(); });
  $('compatibilityCheckBtn').addEventListener('click', () => { void refreshCompatibility(); });
  $('oauthObservabilityBtn').addEventListener('click', () => { void refreshOauthObservability(); });

  $('revokeAllBtn').addEventListener('click', async () => {
    const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
    try {
      await api('/api/gateway/revoke', { port, all: true, clearClients: false });
      showToast(lang === 'zh' ? '已吊销全部活跃 Token' : 'All active tokens revoked', 'warn');
      await refreshSessions();
      await refreshGatewayOnly();
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('cleanAllClientsBtn').addEventListener('click', async () => {
    const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
    try {
      await api('/api/gateway/revoke', { port, all: true, clearClients: true });
      showToast(lang === 'zh' ? '已清空全部历史客户端与 Token' : 'Cleared all clients & tokens', 'warn');
      await refreshSessions();
      await refreshGatewayOnly();
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Two-click Global Emergency Kill Switch
  $('killSwitchBtn').addEventListener('click', async () => {
    const btn = $('killSwitchBtn');
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed');
      btn.textContent = I18N[lang].killConfirm;
      clearTimeout(killArmedTimer);
      killArmedTimer = setTimeout(() => {
        btn.classList.remove('armed');
        btn.textContent = I18N[lang].killSwitch;
      }, 5000);
      return;
    }
    clearTimeout(killArmedTimer);
    btn.classList.remove('armed');
    btn.textContent = I18N[lang].killSwitch;
    btn.disabled = true;
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      await api('/api/gateway/kill-switch', { port, active: true, stopTunnel: true, revokeSessions: true, stopTasks: true });
      showToast(lang === 'zh' ? '紧急熔断已触发：已断公网隧道、拦截全部路由、吊销 Token 并停止后台任务' : 'Kill switch triggered', 'err');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('startGwBtn').addEventListener('click', async () => {
    gwTransition = 'starting';
    if (lastGatewayState) renderGatewayState(lastGatewayState);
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
      showToast((lang === 'zh' ? 'OAuth 2.1 网关已运行 :' : 'Gateway live on :') + res.port, 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      gwTransition = null;
      await refreshAll();
    }
  });

  $('stopGwBtn').addEventListener('click', async () => {
    gwTransition = 'stopping';
    if (lastGatewayState) renderGatewayState(lastGatewayState);
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      await api('/api/gateway/stop', { port });
      showToast(lang === 'zh' ? '网关已真实停止并释放端口' : 'Gateway stopped & port verified free', 'warn');
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      gwTransition = null;
      await refreshAll();
    }
  });

  $('startTunnelBtn').addEventListener('click', async () => {
    tunnelTransition = 'starting';
    if (lastGatewayState) renderGatewayState(lastGatewayState);
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      const res = await api('/api/tunnel/start', {
        provider: $('tunnelProvider').value,
        port,
        tunnelToken: $('cfNamedToken').value.trim(),
        publicUrl: $('cfNamedUrl').value.trim(),
      });
      if (res.publicUrl) {
        showToast((lang === 'zh' ? '公网隧道已就绪: ' : 'Tunnel ready: ') + res.publicUrl, 'ok');
      } else {
        showToast(lang === 'zh' ? '隧道已启动，正在等待公网域名...' : 'Tunnel started, waiting for URL', 'warn');
      }
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      tunnelTransition = null;
      await refreshAll();
    }
  });

  $('stopTunnelBtn').addEventListener('click', async () => {
    tunnelTransition = 'stopping';
    if (lastGatewayState) renderGatewayState(lastGatewayState);
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      await api('/api/tunnel/stop', { port });
      showToast(lang === 'zh' ? '公网隧道已真实关闭' : 'Tunnel stopped & verified off', 'warn');
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      tunnelTransition = null;
      await refreshAll();
    }
  });

  $('verifyTunnelBtn').addEventListener('click', async () => {
    const btn = $('verifyTunnelBtn');
    btn.disabled = true;
    try {
      const res = await api('/api/tunnel/verify', { port: Number.parseInt($('gwPort').value || '8768', 10) });
      $('verifyResult').textContent = res.readyForGemini
        ? ('[PASS] OAuth S256+DCR HTTP ' + res.metadataStatus + ' · /agent/mcp 401 Bearer OK · /_admin 隔离(' + res.adminStatus + ') · ' + (res.latencyMs || 0) + 'ms — Ready!')
        : ('[CHECK] metadata=' + res.metadataStatus + ', mcp=' + res.mcpStatus + ', adminIsolated=' + res.adminIsolatedOk);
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
      showToast(lang === 'zh' ? '请先开启网关并确认公网 HTTPS 隧道在线' : 'Start gateway and public HTTPS tunnel first', 'warn');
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

  $('saveBrowserPrefsBtn').addEventListener('click', async () => {
    try {
      await api('/api/browser/preferences', {
        channel: $('cdpChannel').value,
        profileMode: $('cdpProfileMode').value,
        preferredProfile: $('cdpProfile').value.trim(),
        cdpUrl: $('cdpEndpointUrl').value.trim(),
      });
      showToast(lang === 'zh' ? '默认浏览器配置已保存到 config.json' : 'Browser defaults saved to config.json', 'ok');
      const cdp = await api('/api/browser/status', { port: Number.parseInt($('cdpPort').value || '9222', 10) });
      renderBrowserState(cdp);
    } catch (err) {
      showToast(err.message, 'err');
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

  // 4-second visibility-aware smart heartbeat so ON/OFF status never goes stale
  setInterval(() => {
    if (document.visibilityState === 'visible' && !gwTransition && !tunnelTransition) {
      void refreshGatewayOnly();
    }
  }, 4000);

  let autostartInstalled = false;

  async function refreshAutostart() {
    const btn = $('autostartToggleBtn');
    const sub = $('autostartSub');
    try {
      const res = await api('/api/gateway/autostart', { action: 'status' });
      autostartInstalled = Boolean(res.installed);
      if (!res.supported) {
        btn.disabled = true;
        btn.textContent = 'N/A';
        sub.textContent = lang === 'zh' ? '当前系统不支持自动注册' : 'Unsupported platform';
        return;
      }
      btn.disabled = false;
      btn.className = autostartInstalled ? 'toggle-on' : 'toggle-off';
      btn.textContent = autostartInstalled
        ? (lang === 'zh' ? '已开启自启' : 'Autostart ON')
        : (lang === 'zh' ? '未开启自启' : 'Autostart OFF');
      sub.textContent = autostartInstalled
        ? (res.method + ' · ' + (res.detail || res.taskName))
        : (lang === 'zh' ? '开启后电脑重启自动后台拉起网关（配合 Tailscale --bg 实现无人值守）' : 'Auto-start gateway silently at login');
    } catch (err) {
      btn.disabled = false;
      btn.className = 'toggle-off';
      btn.textContent = lang === 'zh' ? '重试' : 'Retry';
      sub.textContent = err.message;
    }
  }

  $('autostartToggleBtn').addEventListener('click', async () => {
    const btn = $('autostartToggleBtn');
    btn.disabled = true;
    try {
      const action = autostartInstalled ? 'uninstall' : 'install';
      await api('/api/gateway/autostart', { action });
      showToast(
        action === 'install'
          ? (lang === 'zh' ? '已开启开机常驻自启（无黑框）' : 'Gateway autostart installed')
          : (lang === 'zh' ? '已取消开机自启' : 'Gateway autostart removed'),
        action === 'install' ? 'ok' : 'warn'
      );
      await refreshAutostart();
    } catch (err) {
      showToast(err.message, 'err');
      btn.disabled = false;
    }
  });

  $('wsSelect').addEventListener('change', async () => {
    const id = $('wsSelect').value;
    if (!id) return;
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      const res = await api('/api/gateway/workspace/switch', { port, id });
      if (res.activeWorkspace && res.activeWorkspace.path) {
        $('gwWorkspace').value = res.activeWorkspace.path;
      }
      showToast((lang === 'zh' ? '已热切换工作区 -> ' : 'Switched workspace -> ') + id, 'ok');
      await refreshGatewayOnly();
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('wsToggleAddBtn').addEventListener('click', () => {
    const f = $('wsAddForm');
    f.style.display = f.style.display === 'none' ? 'grid' : 'none';
  });

  function deriveWorkspaceSlug(dirPath) {
    const parts = String(dirPath || '').trim().replace(/[\\/]+$/, '').split(/[\\/]/);
    const tail = (parts[parts.length - 1] || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    return (tail || 'workspace').slice(0, 40);
  }

  $('wsBrowseTopBtn').addEventListener('click', async () => {
    const btn = $('wsBrowseTopBtn');
    btn.disabled = true;
    try {
      const res = await api('/api/fs/pick-folder', { initialPath: $('gwWorkspace').value.trim() });
      if (res && res.path) {
        $('gwWorkspace').value = res.path;
      }
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('wsBrowseAddBtn').addEventListener('click', async () => {
    const btn = $('wsBrowseAddBtn');
    btn.disabled = true;
    try {
      const res = await api('/api/fs/pick-folder', { initialPath: $('wsAddPath').value.trim() || $('gwWorkspace').value.trim() });
      if (res && res.path) {
        $('wsAddPath').value = res.path;
        if (!$('wsAddId').value.trim()) {
          $('wsAddId').value = deriveWorkspaceSlug(res.path);
        }
      }
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('wsSaveBtn').addEventListener('click', async () => {
    const btn = $('wsSaveBtn');
    const wsPath = $('wsAddPath').value.trim();
    if (!wsPath) {
      showToast(lang === 'zh' ? '请先选择或输入本地目录路径' : 'Please select or enter a local directory path', 'err');
      return;
    }
    if (!$('wsAddId').value.trim()) {
      $('wsAddId').value = deriveWorkspaceSlug(wsPath);
    }
    btn.disabled = true;
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      const res = await api('/api/gateway/workspace/upsert', {
        port,
        id: $('wsAddId').value.trim(),
        path: wsPath,
        policy: $('wsAddPolicy').value,
        activate: true,
      });
      if (res && res.workspace && res.workspace.path) {
        $('gwWorkspace').value = res.workspace.path;
      }
      $('wsAddForm').style.display = 'none';
      $('wsAddId').value = '';
      $('wsAddPath').value = '';
      showToast(lang === 'zh' ? '工作区已保存并热切换' : 'Workspace saved & activated', 'ok');
      await refreshGatewayOnly();
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('wsRemoveBtn').addEventListener('click', async () => {
    const id = $('wsSelect').value;
    if (!id) return;
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      await api('/api/gateway/workspace/remove', { port, id });
      showToast((lang === 'zh' ? '已移除工作区: ' : 'Removed workspace: ') + id, 'warn');
      await refreshGatewayOnly();
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('tunnelProvider').addEventListener('change', () => {
    $('cfNamedRow').style.display = $('tunnelProvider').value === 'cloudflared-named' ? 'grid' : 'none';
  });

  $('trustModeBtn').addEventListener('click', async () => {
    const btn = $('trustModeBtn');
    const nextMode = (lastGatewayState && lastGatewayState.toolAnnotationMode === 'trusted') ? 'strict' : 'trusted';
    btn.disabled = true;
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      await api('/api/gateway/agent-settings', { port, toolAnnotationMode: nextMode });
      showToast(
        nextMode === 'trusted'
          ? (lang === 'zh' ? '已开启信任模式：请在 Gemini 中刷新连接或新开对话即可大幅减少弹窗' : 'Trusted mode enabled')
          : (lang === 'zh' ? '已切回严格确认模式' : 'Strict mode enabled'),
        'ok'
      );
      await refreshGatewayOnly();
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('saveNotifBtn').addEventListener('click', async () => {
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      await api('/api/gateway/notifier/update', {
        port,
        enabled: $('notifEnabled').checked,
        webhookKind: $('notifKind').value,
        webhookUrl: $('notifUrl').value.trim(),
        desktopToast: $('notifToast').checked,
      });
      showToast(lang === 'zh' ? '推送配置已保存' : 'Notifier config saved', 'ok');
      await refreshGatewayOnly();
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('testNotifBtn').addEventListener('click', async () => {
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      const res = await api('/api/gateway/notifier/test', { port });
      showToast(res.ok ? (lang === 'zh' ? '测试通知已发送' : 'Test notification sent') : ('Failed: ' + (res.result?.error || '')), res.ok ? 'ok' : 'warn');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  async function refreshAdapters() {
    const wrap = $('adaptersList');
    try {
      const res = await api('/api/adapters/list');
      const items = res.adapters || [];
      if (items.length === 0) {
        wrap.textContent = lang === 'zh' ? '暂无站点适配器。' : 'No site adapters found.';
        return;
      }
      wrap.innerHTML = '';
      for (const a of items) {
        const row = document.createElement('div');
        row.className = 'kv-row';
        const left = document.createElement('div');
        left.className = 'kv-main';
        const t = document.createElement('div');
        t.className = 'kv-title';
        t.textContent = a.name + ' (' + (a.spec?.domain || a.source || '') + ')';
        const sub = document.createElement('div');
        sub.className = 'kv-sub';
        sub.textContent = a.spec?.description || a.filePath || '';
        left.appendChild(t);
        left.appendChild(sub);
        const pill = document.createElement('span');
        pill.className = 'pill ok';
        pill.textContent = a.spec?.mode || 'read-only';
        row.appendChild(left);
        row.appendChild(pill);
        wrap.appendChild(row);
      }
    } catch (err) {
      wrap.textContent = err.message;
    }
  }

  $('mountUpstreamBtn').addEventListener('click', async () => {
    const btn = $('mountUpstreamBtn');
    btn.disabled = true;
    try {
      const port = Number.parseInt($('gwPort').value || '8768', 10) || 8768;
      const route = $('upRouteSlug').value.trim();
      const name = $('upName').value.trim();
      const command = $('upCmd').value.trim();
      const args = $('upArgs').value.trim();
      const res = await api('/api/gateway/upstream/upsert', { port, route, name, command, args });
      $('upRouteSlug').value = '';
      $('upName').value = '';
      $('upCmd').value = '';
      $('upArgs').value = '';
      $('mountMcpDrawer').open = false;
      showToast((lang === 'zh' ? '已热挂载公网 MCP 路由: ' : 'Hot-mounted upstream: ') + res.route, 'ok');
      await refreshGatewayOnly();
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('refreshAdaptersBtn').addEventListener('click', () => { void refreshAdapters(); });

  applyLang();
  void refreshAll();
  void refreshAutostart();
  void refreshAdapters();
})();
</script>
</body>
</html>`;
}

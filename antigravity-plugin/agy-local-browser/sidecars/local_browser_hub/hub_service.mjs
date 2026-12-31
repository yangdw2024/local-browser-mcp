import { execFile, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildPlatformCards, checkPlatformCompatibility, normalizePublicUrl, readSanitizedAuditTimeline } from './compatibility.mjs';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '../..');

export const SIDECAR_VERSION = '1.2.1';
export const SUPPORTED_CHANNELS = ['auto', 'chrome', 'edge', 'brave', 'chromium'];
export const SUPPORTED_PROFILE_MODES = ['research', 'managed', 'attach'];
export const SUPPORTED_SECURITY_MODES = ['standard', 'research-strict', 'custom'];
export const SUPPORTED_WRITE_POLICIES = ['read-only', 'confirm-cross-origin', 'allow-allowlisted', 'unrestricted'];
export const SUPPORTED_TUNNELS = ['cloudflared', 'cloudflared-named', 'tailscale'];
export const PASSCODE_RE = /^[A-Za-z0-9._-]{6,64}$/;

const MAX_LOG_CHARS = 16 * 1024;

export function validatePort(port, fallback = 8768, minPort = 1) {
  if (port === undefined || port === null || port === '') return fallback;
  const num = Number.parseInt(String(port), 10);
  if (!Number.isInteger(num) || num < minPort || num > 65535) {
    throw new Error(`Invalid port: ${port} (must be ${minPort}-65535)`);
  }
  return num;
}

export function validateHttpUrl(raw, { requireHttps = false, allowBlank = false } = {}) {
  const val = String(raw || '').trim();
  if (!val) {
    if (allowBlank) return '';
    throw new Error('URL is required');
  }
  if (allowBlank && val === 'about:blank') return 'about:blank';
  let parsed;
  try {
    parsed = new URL(val);
  } catch {
    throw new Error(`Invalid URL: ${val}`);
  }
  if (requireHttps) {
    if (parsed.protocol !== 'https:') {
      throw new Error(`Public tunnel URL must use https:// (got ${parsed.protocol})`);
    }
  } else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`URL must use http:// or https:// (got ${parsed.protocol})`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function validatePasscode(raw) {
  const val = String(raw || '').trim();
  if (!val) {
    return crypto.randomBytes(9).toString('base64url');
  }
  if (!PASSCODE_RE.test(val)) {
    throw new Error('Passcode must be 6-64 characters matching [A-Za-z0-9._-]');
  }
  return val;
}

export function validateWorkspaceDir(raw) {
  const val = String(raw || '').trim();
  if (!val) {
    throw new Error('Workspace directory is required when enabling /agent/mcp');
  }
  const abs = resolve(val);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    throw new Error(`Workspace directory does not exist: ${abs}`);
  }
  return abs;
}

export function stripProxyEnv(env = process.env) {
  const clean = { ...env };
  for (const key of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'http_proxy',
    'https_proxy',
    'all_proxy',
  ]) {
    delete clean[key];
  }
  return clean;
}

export function copyToSystemClipboard(text, spawnSyncImpl = spawnSync) {
  const payload = String(text ?? '');
  if (!payload) throw new Error('Clipboard text cannot be empty');
  if (payload.length > 65536) throw new Error('Clipboard text exceeds 64KB limit');

  const attempts = process.platform === 'win32'
    ? [['clip.exe', []]]
    : process.platform === 'darwin'
      ? [['pbcopy', []]]
      : [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]];

  for (const [bin, args] of attempts) {
    try {
      const res = spawnSyncImpl(bin, args, {
        input: payload,
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true,
        shell: false,
      });
      if (res.status === 0) {
        return { ok: true, backend: bin };
      }
    } catch {
      // try next clipboard utility
    }
  }
  throw new Error('No OS clipboard utility succeeded');
}

export function discoverDevToolsActivePorts(home = homedir(), env = process.env) {
  const candidates = process.platform === 'win32'
    ? [
      { channel: 'chrome', file: join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Google', 'Chrome', 'User Data', 'DevToolsActivePort') },
      { channel: 'edge', file: join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Microsoft', 'Edge', 'User Data', 'DevToolsActivePort') },
      { channel: 'brave', file: join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'BraveSoftware', 'Brave-Browser', 'User Data', 'DevToolsActivePort') },
    ]
    : process.platform === 'darwin'
      ? [
        { channel: 'chrome', file: join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'DevToolsActivePort') },
        { channel: 'edge', file: join(home, 'Library', 'Application Support', 'Microsoft Edge', 'DevToolsActivePort') },
      ]
      : [
        { channel: 'chrome', file: join(home, '.config', 'google-chrome', 'DevToolsActivePort') },
        { channel: 'chromium', file: join(home, '.config', 'chromium', 'DevToolsActivePort') },
        { channel: 'edge', file: join(home, '.config', 'microsoft-edge', 'DevToolsActivePort') },
      ];

  const found = [];
  for (const c of candidates) {
    if (!existsSync(c.file)) continue;
    try {
      const lines = readFileSync(c.file, 'utf8').trim().split(/\r?\n/);
      if (lines.length >= 2 && /^\d+$/.test(lines[0].trim()) && lines[1].trim().startsWith('/')) {
        found.push({
          channel: c.channel,
          port: Number.parseInt(lines[0].trim(), 10),
          wsUrl: `ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`,
        });
      }
    } catch {
      // ignore unreadable port file
    }
  }
  return found;
}

export function detectExistingTailscaleFunnelInfo(port, spawnSyncImpl = spawnSync) {
  try {
    const res = spawnSyncImpl('tailscale', ['funnel', 'status'], {
      encoding: 'utf8',
      timeout: 2500,
      windowsHide: true,
      shell: false,
    });
    if (res.status !== 0 || !res.stdout) return null;
    let currentUrl = null;
    for (const line of res.stdout.split(/\r?\n/)) {
      const urlMatch = /^(https:\/\/[a-z0-9.-]+\.ts\.net(?::(\d+))?)\s+\(Funnel on\)/i.exec(line.trim());
      if (urlMatch) {
        currentUrl = {
          publicUrl: urlMatch[1],
          httpsPort: urlMatch[2] ? Number.parseInt(urlMatch[2], 10) : 443,
        };
        continue;
      }
      if (currentUrl && new RegExp(`proxy\\s+http://(?:127\\.0\\.0\\.1|localhost):${port}\\b`, 'i').test(line)) {
        return currentUrl;
      }
    }
  } catch {
    // tailscale not installed or offline
  }
  return null;
}

export function detectExistingTailscaleFunnel(port, spawnSyncImpl = spawnSync) {
  return detectExistingTailscaleFunnelInfo(port, spawnSyncImpl)?.publicUrl || null;
}

export function extractTunnelUrl(text) {
  const cf = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(text);
  if (cf) return cf[0];
  const ts = /https:\/\/[a-z0-9.-]+\.ts\.net(?::\d+)?/i.exec(text);
  if (ts) return ts[0];
  return null;
}

function appendLog(current, chunk) {
  const next = current + String(chunk || '');
  return next.length > MAX_LOG_CHARS ? next.slice(-MAX_LOG_CHARS) : next;
}

function readLocalRuntimeConfig() {
  const runtimeCfgPath = join(PLUGIN_ROOT, 'runtime.json');
  if (existsSync(runtimeCfgPath)) {
    try {
      return JSON.parse(readFileSync(runtimeCfgPath, 'utf8'));
    } catch {
      return {};
    }
  }
  return {};
}

export function resolveCliInvocation(env = process.env) {
  const runtimeCfg = readLocalRuntimeConfig();
  const candidates = [
    env.LOCAL_BROWSER_MCP_CLI,
    runtimeCfg.cliPath,
    join(REPO_ROOT, 'dist', 'cli.js'),
  ].filter(Boolean);

  for (const cand of candidates) {
    if (existsSync(cand)) {
      return { command: process.execPath, prefixArgs: [cand], source: cand };
    }
  }
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return { command: npxBin, prefixArgs: ['-y', 'local-browser-mcp'], source: 'npx:local-browser-mcp' };
}

export function validateCdpUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  let parsed;
  try {
    parsed = new URL(val);
  } catch {
    throw new Error(`Invalid CDP URL: ${val}`);
  }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol)) {
    throw new Error(`CDP URL must use http://, https://, ws://, or wss:// (got ${parsed.protocol})`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function readPreferencesSafe(home = homedir()) {
  const configPath = join(home, '.local-browser-mcp', 'config.json');
  const legacyPath = join(home, '.local-browser-mcp', 'preferences.json');
  const prefPath = existsSync(configPath) ? configPath : legacyPath;
  if (!existsSync(prefPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(prefPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return {
      ...parsed,
      preferredChannel: SUPPORTED_CHANNELS.includes(parsed.preferredChannel) ? parsed.preferredChannel : 'auto',
      profileMode: SUPPORTED_PROFILE_MODES.includes(parsed.profileMode) ? parsed.profileMode : 'research',
      preferredProfile: typeof parsed.preferredProfile === 'string' ? parsed.preferredProfile.trim() : '',
      cdpUrl: typeof parsed.cdpUrl === 'string' ? parsed.cdpUrl.trim() : '',
    };
  } catch {
    return null;
  }
}

export function writePreferencesSafe(patch = {}, home = homedir()) {
  const dir = join(home, '.local-browser-mcp');
  const configPath = join(dir, 'config.json');
  let existing = {};
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        existing = parsed;
      }
    } catch {
      existing = {};
    }
  }
  const next = { ...existing };
  if (patch.preferredChannel !== undefined) {
    const ch = String(patch.preferredChannel || 'auto').toLowerCase();
    if (!SUPPORTED_CHANNELS.includes(ch)) {
      throw new Error(`Unsupported browser channel: ${ch}`);
    }
    next.preferredChannel = ch;
  }
  if (patch.profileMode !== undefined) {
    const pm = String(patch.profileMode || 'research').toLowerCase();
    if (!SUPPORTED_PROFILE_MODES.includes(pm)) {
      throw new Error(`Unsupported profileMode: ${pm}`);
    }
    next.profileMode = pm;
  }
  if (patch.preferredProfile !== undefined) {
    const prof = String(patch.preferredProfile || '').trim();
    if (prof) next.preferredProfile = prof;
    else delete next.preferredProfile;
  }
  if (patch.cdpUrl !== undefined) {
    const cdpUrl = validateCdpUrl(patch.cdpUrl);
    if (cdpUrl) next.cdpUrl = cdpUrl;
    else delete next.cdpUrl;
  }
  next.updatedAt = new Date().toISOString();
  mkdirSync(dir, { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return readPreferencesSafe(home);
}

export function readGatewayPidSafe(home = homedir()) {
  const pidPath = join(home, '.local-browser-mcp', 'gateway.pid');
  if (!existsSync(pidPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(pidPath, 'utf8'));
    if (parsed && typeof parsed.pid === 'number' && typeof parsed.adminToken === 'string') {
      return parsed;
    }
  } catch {
    // ignore corrupt pid file
  }
  return null;
}

export function readPersistedPasscodeSafe(home = homedir()) {
  const secretPath = join(home, '.local-browser-mcp', 'gateway-secret.json');
  if (!existsSync(secretPath)) return '';
  try {
    const parsed = JSON.parse(readFileSync(secretPath, 'utf8'));
    if (typeof parsed?.oauthPasscode === 'string' && parsed.oauthPasscode.trim()) {
      return parsed.oauthPasscode.trim();
    }
  } catch {
    // ignore
  }
  return '';
}

function isWindowsAppStub(exePath) {
  return process.platform === 'win32' && /\\microsoft\\windowsapps\\/i.test(String(exePath || ''));
}

function killProcessTreeSafe(pid, spawnSyncImpl = spawnSync) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      spawnSyncImpl('taskkill', ['/PID', String(pid), '/T', '/F'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
        shell: false,
      });
      return;
    } catch {
      // fall through
    }
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // process already gone
  }
}

export function detectLocalTools(spawnSyncImpl = spawnSync) {
  const names = [
    { name: 'codex', role: 'agent', label: 'OpenAI Codex CLI' },
    { name: 'claude', role: 'agent', label: 'Claude Code CLI' },
    { name: 'dsh', role: 'agent', label: 'DeepSeek Harness CLI' },
    { name: 'agy', role: 'agent', label: 'Antigravity CLI' },
    { name: 'gemini', role: 'agent', label: 'Gemini CLI' },
    { name: 'opencode', role: 'agent', label: 'OpenCode CLI' },
    { name: 'doubao', role: 'agent', label: 'Doubao CLI' },
    { name: 'cli-hub', role: 'cli', label: 'CLI-Hub Registry' },
    { name: 'douyin-open-cli', role: 'cli', label: 'Douyin Open CLI' },
    { name: 'omni-desktop', role: 'cli', label: 'Omni Desktop CLI' },
    { name: 'cloudflared', role: 'tunnel', label: 'Cloudflare Tunnel' },
    { name: 'tailscale', role: 'tunnel', label: 'Tailscale Funnel' },
    { name: 'git', role: 'runtime', label: 'Git' },
    { name: 'node', role: 'runtime', label: 'Node.js' },
    { name: 'python', role: 'runtime', label: 'Python' },
  ];
  const finder = process.platform === 'win32' ? 'where' : 'which';
  return names.map(item => {
    try {
      const res = spawnSyncImpl(finder, [item.name], {
        encoding: 'utf8',
        timeout: 2500,
        windowsHide: true,
        shell: false,
      });
      if (res.status === 0 && res.stdout?.trim()) {
        const lines = res.stdout.trim().split(/\r?\n/).map(l => l.trim()).filter(l => l && !isWindowsAppStub(l));
        const realPath = process.platform === 'win32'
          ? (lines.find(l => /\.(exe|com)$/i.test(l)) || lines.find(l => /\.(cmd|bat)$/i.test(l)) || lines[0])
          : lines[0];
        if (realPath) {
          return { ...item, available: true, path: realPath };
        }
      }
    } catch {
      // ignore probe failure
    }
    return { ...item, available: false, path: null };
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonSafe(url, timeoutMs = 1500) {
  try {
    const resp = await fetchWithTimeout(url, {}, timeoutMs);
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

export async function probeCdp(port = 9222, fetchJsonImpl = fetchJsonSafe) {
  const safePort = validatePort(port, 9222, 1);
  const version = await fetchJsonImpl(`http://127.0.0.1:${safePort}/json/version`);
  if (!version) {
    return {
      ok: true,
      online: false,
      port: safePort,
      browser: null,
      tabs: [],
    };
  }
  const rawTabs = (await fetchJsonImpl(`http://127.0.0.1:${safePort}/json/list`)) || [];
  const tabs = Array.isArray(rawTabs)
    ? rawTabs
      .filter(t => t && t.type === 'page')
      .map(t => ({
        id: String(t.id || ''),
        title: String(t.title || '').slice(0, 120),
        url: String(t.url || '').slice(0, 260),
        isGemini: /gemini\.google\.com/i.test(String(t.url || '')),
      }))
    : [];
  return {
    ok: true,
    online: true,
    port: safePort,
    browser: version.Browser || 'Chromium',
    tabs,
  };
}

export async function verifyPublicGateway(publicUrl, fetchImpl = fetchWithTimeout) {
  const base = validateHttpUrl(publicUrl, { requireHttps: true });
  const metaUrl = `${base}/.well-known/oauth-authorization-server`;
  const mcpUrl = `${base}/agent/mcp`;

  let metadataOk = false;
  let metadataStatus = 0;
  let supportsS256 = false;
  let hasRegistration = false;
  let metadataError = null;
  try {
    const resp = await fetchImpl(metaUrl, { method: 'GET' }, 6000);
    metadataStatus = resp.status;
    if (resp.ok) {
      const json = await resp.json();
      supportsS256 = Array.isArray(json.code_challenge_methods_supported) && json.code_challenge_methods_supported.includes('S256');
      hasRegistration = Boolean(json.registration_endpoint);
      metadataOk = supportsS256 && hasRegistration;
    }
  } catch (err) {
    metadataError = err?.message || 'metadata_fetch_failed';
  }

  let authChallengeOk = false;
  let mcpStatus = 0;
  let wwwAuth = '';
  let mcpError = null;
  try {
    const resp = await fetchImpl(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }, 6000);
    mcpStatus = resp.status;
    wwwAuth = resp.headers.get('www-authenticate') || '';
    authChallengeOk = resp.status === 401 && /bearer/i.test(wwwAuth);
  } catch (err) {
    mcpError = err?.message || 'mcp_probe_failed';
  }

  let adminIsolatedOk = true;
  let adminStatus = 0;
  const probeStartMs = Date.now();
  try {
    const resp = await fetchImpl(`${base}/_admin/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }, 5000);
    adminStatus = resp.status;
    adminIsolatedOk = resp.status === 404 || resp.status === 403 || resp.status === 401;
  } catch {
    adminIsolatedOk = true;
  }
  const latencyMs = Date.now() - probeStartMs;

  return {
    ok: true,
    publicUrl: base,
    agentMcpUrl: `${base}/agent/mcp`,
    browserMcpUrl: `${base}/browser/mcp`,
    metadataOk,
    metadataStatus,
    supportsS256,
    hasRegistration,
    metadataError,
    authChallengeOk,
    mcpStatus,
    wwwAuth,
    mcpError,
    adminIsolatedOk,
    adminStatus,
    latencyMs,
    readyForGemini: metadataOk && authChallengeOk && adminIsolatedOk,
  };
}

export function createHubService({
  env = process.env,
  home = homedir(),
  fetchJsonImpl = fetchJsonSafe,
  fetchImpl = fetchWithTimeout,
  execImpl = execFileAsync,
  spawnImpl = spawn,
  spawnSyncImpl = spawnSync,
} = {}) {
  const cli = resolveCliInvocation(env);

  let gwProc = null;
  let gwMeta = {
    running: false,
    managed: false,
    port: 8768,
    workspace: '',
    passcode: '',
    startedAt: null,
    logs: '',
  };

  let tunnelProc = null;
  let tunnelMeta = {
    running: false,
    provider: null,
    port: 8768,
    httpsPort: 443,
    publicUrl: null,
    startedAt: null,
    logs: '',
  };

  const runCli = async (cliArgs, timeout = 25000) => {
    const useShell = process.platform === 'win32' && cli.command.toLowerCase().endsWith('.cmd');
    const { stdout, stderr } = await execImpl(cli.command, [...cli.prefixArgs, ...cliArgs], {
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      shell: useShell,
    });
    return { stdout: String(stdout || ''), stderr: String(stderr || '') };
  };

  const callGatewayAdmin = async (port, adminPath, payload = {}, timeoutMs = 2500) => {
    const pidRec = readGatewayPidSafe(home);
    if (!pidRec || pidRec.port !== port || !pidRec.adminToken) {
      return null;
    }
    try {
      const resp = await fetchImpl(`http://127.0.0.1:${port}${adminPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Gateway-Admin-Token': pidRec.adminToken,
        },
        body: JSON.stringify(payload || {}),
      }, timeoutMs);
      const parsed = await resp.json().catch(() => null);
      if (!resp.ok) {
        if (parsed && typeof parsed === 'object') {
          return { ok: false, status: resp.status, ...parsed };
        }
        return { ok: false, status: resp.status, error: `Gateway admin HTTP ${resp.status}` };
      }
      return parsed;
    } catch {
      return null;
    }
  };

  const stopGateway = async (data = {}) => {
    const port = validatePort(data?.port ?? gwMeta.port, 8768, 1024);

    if (gwProc) {
      const managedPid = gwProc.pid;
      try { gwProc.kill('SIGTERM'); } catch {}
      if (managedPid) {
        killProcessTreeSafe(managedPid, spawnSyncImpl);
      }
      gwProc = null;
    }

    gwMeta = {
      ...gwMeta,
      running: false,
      managed: false,
    };

    // Check if an external or lingering gateway is still bound on the port
    let liveHealth = await fetchJsonImpl(`http://127.0.0.1:${port}/health`, 1000);
    if (liveHealth && liveHealth.status === 'ok') {
      // First try graceful loopback admin shutdown
      await callGatewayAdmin(port, '/_admin/shutdown', {}, 2000);
      for (let i = 0; i < 8; i++) {
        await new Promise(r => setTimeout(r, 250));
        liveHealth = await fetchJsonImpl(`http://127.0.0.1:${port}/health`, 800);
        if (!liveHealth || liveHealth.status !== 'ok') break;
      }
    }

    // If still alive and we have a matching PID record, force-stop its process tree
    if (liveHealth && liveHealth.status === 'ok') {
      const pidRec = readGatewayPidSafe(home);
      if (pidRec && pidRec.port === port && pidRec.pid) {
        killProcessTreeSafe(pidRec.pid, spawnSyncImpl);
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 250));
          liveHealth = await fetchJsonImpl(`http://127.0.0.1:${port}/health`, 800);
          if (!liveHealth || liveHealth.status !== 'ok') break;
        }
      }
    }

    const stillOnline = Boolean(liveHealth && liveHealth.status === 'ok');
    return {
      ok: !stillOnline,
      stopped: !stillOnline,
      stillOnline,
      port,
      ...(stillOnline ? { error: `Port 127.0.0.1:${port} is still responding (external process without PID control). Stop it manually in terminal.` } : {}),
    };
  };

  const stopTunnel = async (data = {}) => {
    const port = validatePort(data?.port ?? tunnelMeta.port ?? gwMeta.port, 8768, 1024);

    if (tunnelProc) {
      const tPid = tunnelProc.pid;
      try { tunnelProc.kill('SIGTERM'); } catch {}
      if (tPid) {
        killProcessTreeSafe(tPid, spawnSyncImpl);
      }
      tunnelProc = null;
    }

    // Also turn off persistent Tailscale Funnel if active on this port
    const tsInfo = detectExistingTailscaleFunnelInfo(port, spawnSyncImpl);
    if (tsInfo) {
      const cleanEnv = stripProxyEnv(env);
      const args = tsInfo.httpsPort && tsInfo.httpsPort !== 443
        ? ['funnel', `--https=${tsInfo.httpsPort}`, 'off']
        : ['funnel', 'off'];
      try {
        spawnSyncImpl('tailscale', args, {
          env: cleanEnv,
          encoding: 'utf8',
          timeout: 5000,
          windowsHide: true,
          shell: false,
        });
      } catch {
        // ignore
      }
    }

    tunnelMeta = {
      ...tunnelMeta,
      running: false,
      publicUrl: null,
    };

    const remaining = detectExistingTailscaleFunnelInfo(port, spawnSyncImpl);
    const stillLive = Boolean(remaining);
    return {
      ok: !stillLive,
      stopped: !stillLive,
      stillLive,
      port,
      ...(stillLive ? { error: `Tailscale Funnel (${remaining.publicUrl}) is still active; run "tailscale funnel off" manually.` } : {}),
    };
  };

  const resolvePublicUrl = async (data = {}) => {
    const requested = typeof data.publicUrl === 'string' ? data.publicUrl.trim() : '';
    if (requested) return normalizePublicUrl(requested);
    if (tunnelMeta.publicUrl) return normalizePublicUrl(tunnelMeta.publicUrl);
    const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
    const status = await (async () => {
      try { return await service.gatewayStatus({ port }); } catch { return null; }
    })();
    return normalizePublicUrl(status?.tunnel?.publicUrl || status?.publicUrl || '');
  };

  const service = {
    health() {
      const prefs = readPreferencesSafe(home);
      return {
        ok: true,
        plugin: 'agy-local-browser',
        version: SIDECAR_VERSION,
        platform: process.platform,
        cliSource: cli.source,
        gatewayRunning: Boolean(gwProc && gwMeta.running),
        tunnelRunning: Boolean(tunnelProc && tunnelMeta.running),
        publicUrl: tunnelMeta.publicUrl,
        preferences: prefs,
      };
    },

    async browserStatus(data = {}) {
      const prefs = readPreferencesSafe(home);
      const activePorts = discoverDevToolsActivePorts(home, env);
      const port = validatePort(data.port, activePorts[0]?.port || 9222, 1);
      const cdp = await probeCdp(port, fetchJsonImpl);
      return {
        ...cdp,
        activePorts,
        supportedChannels: SUPPORTED_CHANNELS,
        supportedProfileModes: SUPPORTED_PROFILE_MODES,
        preferences: prefs,
      };
    },

    async updateBrowserPreferences(data = {}) {
      const patch = {};
      if (data.channel !== undefined || data.preferredChannel !== undefined) {
        patch.preferredChannel = data.preferredChannel ?? data.channel;
      }
      if (data.profileMode !== undefined) {
        patch.profileMode = data.profileMode;
      }
      if (data.preferredProfile !== undefined || data.profile !== undefined) {
        patch.preferredProfile = data.preferredProfile ?? data.profile;
      }
      if (data.cdpUrl !== undefined) {
        patch.cdpUrl = data.cdpUrl;
      }
      const preferences = writePreferencesSafe(patch, home);
      return {
        ok: true,
        preferences,
      };
    },

    async launchBrowser(data = {}) {
      const channel = String(data.channel || 'auto').toLowerCase();
      if (!SUPPORTED_CHANNELS.includes(channel)) {
        throw new Error(`Unsupported browser channel: ${channel}`);
      }
      const port = validatePort(data.port, 9222, 1);
      const url = validateHttpUrl(data.url || '', { allowBlank: true });
      const args = ['launch', '--port', String(port)];
      if (channel !== 'auto') args.push('--channel', channel);
      if (data.research !== false) args.push('--research');
      else args.push('--managed');
      if (url) args.push('--url', url);
      const res = await runCli(args, 20000);
      return {
        ok: true,
        port,
        channel,
        output: (res.stdout || res.stderr).trim().slice(0, 2000),
      };
    },

    async updateSecurity(data = {}) {
      const args = ['security'];
      if (data.mode) {
        if (!SUPPORTED_SECURITY_MODES.includes(data.mode)) {
          throw new Error(`Unsupported security mode: ${data.mode}`);
        }
        args.push('--mode', data.mode);
      }
      if (data.writePolicy) {
        if (!SUPPORTED_WRITE_POLICIES.includes(data.writePolicy)) {
          throw new Error(`Unsupported writePolicy: ${data.writePolicy}`);
        }
        args.push('--write-policy', data.writePolicy);
      }
      if (typeof data.allowEvaluate === 'boolean') {
        args.push('--allow-evaluate', String(data.allowEvaluate));
      }
      const res = await runCli(args, 10000);
      return {
        ok: true,
        output: (res.stdout || res.stderr).trim().slice(0, 2000),
        preferences: readPreferencesSafe(home),
      };
    },

    async gatewayStatus(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const liveHealth = await fetchJsonImpl(`http://127.0.0.1:${port}/health`, 1200);
      const externalOnline = Boolean(liveHealth && liveHealth.status === 'ok');
      const managedOnline = Boolean(gwProc && gwMeta.running);
      const online = externalOnline || managedOnline;
      const adminStatus = online ? await callGatewayAdmin(port, '/_admin/status', {}, 1500) : null;
      const pidRec = readGatewayPidSafe(home);

      const detectedTs = detectExistingTailscaleFunnelInfo(port, spawnSyncImpl);
      const effectivePublicUrl = tunnelMeta.publicUrl || detectedTs?.publicUrl || null;
      const effectiveProvider = tunnelMeta.publicUrl
        ? tunnelMeta.provider
        : (detectedTs ? 'tailscale' : tunnelMeta.provider);
      const effectiveTunnelRunning = Boolean((tunnelProc && tunnelMeta.running) || detectedTs);

      const persistedPasscode = readPersistedPasscodeSafe(home);
      const effectivePasscode = adminStatus?.passcode || (gwMeta.managed ? gwMeta.passcode : '') || persistedPasscode;

      return {
        ok: true,
        port,
        online,
        managed: managedOnline,
        controlSource: managedOnline ? 'managed' : (online ? 'external' : 'stopped'),
        canAdminControl: Boolean(adminStatus?.ok),
        pid: adminStatus?.pid ?? (pidRec?.port === port ? pidRec.pid : null),
        uptimeSec: adminStatus?.uptimeSec ?? liveHealth?.uptimeSec ?? null,
        killSwitchActive: Boolean(adminStatus?.killSwitchActive ?? liveHealth?.killSwitchActive),
        sessionsCount: adminStatus?.sessionsCount ?? null,
        totalClients: adminStatus?.totalClients ?? null,
        activeTasks: adminStatus?.activeTasks ?? 0,
        queuedTasks: adminStatus?.queuedTasks ?? 0,
        maxConcurrentHeavy: adminStatus?.maxConcurrentHeavy ?? 2,
        toolAnnotationMode: adminStatus?.toolAnnotationMode ?? 'strict',
        notifier: adminStatus?.notifier ?? { enabled: false, webhookKind: 'feishu', desktopToast: false },
        activeWorkspaceId: adminStatus?.activeWorkspaceId ?? null,
        workspaces: Array.isArray(adminStatus?.workspaces) ? adminStatus.workspaces : [],
        routes: adminStatus?.routes ?? null,
        health: liveHealth,
        workspace: adminStatus?.workspace || gwMeta.workspace || '',
        passcode: effectivePasscode,
        startedAt: adminStatus?.startedAt || gwMeta.startedAt,
        logs: gwMeta.logs.slice(-4000),
        tunnel: {
          running: effectiveTunnelRunning,
          external: Boolean(!tunnelProc && detectedTs),
          persistentBg: Boolean(detectedTs),
          provider: effectiveProvider,
          port: effectiveTunnelRunning ? port : tunnelMeta.port,
          httpsPort: detectedTs?.httpsPort ?? tunnelMeta.httpsPort ?? 443,
          publicUrl: effectivePublicUrl,
          agentMcpUrl: effectivePublicUrl ? `${effectivePublicUrl}/agent/mcp` : null,
          browserMcpUrl: effectivePublicUrl ? `${effectivePublicUrl}/browser/mcp` : null,
          logs: tunnelMeta.logs.slice(-4000),
        },
      };
    },

    async startGateway(data = {}) {
      const port = validatePort(data.port, 8768, 1024);
      const workspace = validateWorkspaceDir(data.workspace);
      const rawPasscode = String(data.passcode || '').trim();
      const persistedPasscode = readPersistedPasscodeSafe(home);
      const passcode = rawPasscode
        ? validatePasscode(rawPasscode)
        : (persistedPasscode || validatePasscode(''));
      const detectedFunnelUrl = detectExistingTailscaleFunnel(port, spawnSyncImpl);
      const publicUrl = data.publicUrl ? validateHttpUrl(data.publicUrl, { requireHttps: true }) : (detectedFunnelUrl || '');
      const allowedPresets = new Set(['gemini', 'chatgpt', 'claude']);
      const oauthClients = Array.isArray(data.oauthClients)
        ? data.oauthClients.map(s => String(s).trim().toLowerCase()).filter(s => allowedPresets.has(s))
        : ['gemini', 'chatgpt', 'claude'];

      // Cleanly stop any existing managed OR external gateway on this port before starting
      const existingHealth = await fetchJsonImpl(`http://127.0.0.1:${port}/health`, 800);
      if (gwProc || (existingHealth && existingHealth.status === 'ok')) {
        const stopRes = await stopGateway({ port });
        if (stopRes.stillOnline) {
          throw new Error(stopRes.error || `Port 127.0.0.1:${port} is already occupied by an unmanaged process.`);
        }
      }

      const args = [
        ...cli.prefixArgs,
        'gateway',
        '--enable-agent',
        '--workspace', workspace,
        '--host', '127.0.0.1',
        '--port', String(port),
        '--auth', 'oauth',
      ];
      if (rawPasscode) {
        args.push('--auth-passcode', passcode);
      }
      if (oauthClients.length > 0) {
        args.push('--oauth-clients', oauthClients.join(','));
      }
      if (publicUrl) {
        args.push('--public-url', publicUrl);
      }

      const useShell = process.platform === 'win32' && cli.command.toLowerCase().endsWith('.cmd');
      const child = spawnImpl(cli.command, args, {
        cwd: workspace,
        windowsHide: true,
        shell: useShell,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      gwProc = child;
      gwMeta = {
        running: true,
        managed: true,
        port,
        workspace,
        passcode,
        startedAt: new Date().toISOString(),
        logs: '',
      };

      child.stdout?.on('data', d => { gwMeta.logs = appendLog(gwMeta.logs, d.toString('utf8')); });
      child.stderr?.on('data', d => { gwMeta.logs = appendLog(gwMeta.logs, d.toString('utf8')); });
      child.once('exit', code => {
        gwMeta.logs = appendLog(gwMeta.logs, `\n[gateway exited with code ${code}]\n`);
        gwMeta.running = false;
        gwMeta.managed = false;
        if (gwProc === child) gwProc = null;
      });

      let health = null;
      for (let i = 0; i < 25; i++) {
        await new Promise(r => setTimeout(r, 250));
        if (!gwMeta.running) break;
        health = await fetchJsonImpl(`http://127.0.0.1:${port}/health`, 1000);
        if (health && health.status === 'ok') break;
      }

      if (!health || health.status !== 'ok') {
        throw new Error(`Gateway failed to become healthy on 127.0.0.1:${port}. Logs: ${gwMeta.logs.slice(-600)}`);
      }

      const adminStatus = await callGatewayAdmin(port, '/_admin/status', {}, 1500);
      const effectivePasscode = adminStatus?.passcode || passcode;
      gwMeta.passcode = effectivePasscode;

      return {
        ok: true,
        port,
        workspace,
        passcode: effectivePasscode,
        health,
        oauthMetadataUrl: `http://127.0.0.1:${port}/.well-known/oauth-authorization-server`,
      };
    },

    async stopGateway(data = {}) {
      return await stopGateway(data);
    },

    async startTunnel(data = {}) {
      const provider = String(data.provider || 'tailscale').toLowerCase();
      if (!SUPPORTED_TUNNELS.includes(provider)) {
        throw new Error(`Unsupported tunnel provider: ${provider}`);
      }
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const cleanEnv = stripProxyEnv(env);

      // Tailscale Funnel persistent background mode (--bg) survives Antigravity restarts
      if (provider === 'tailscale') {
        if (tunnelProc) {
          const tPid = tunnelProc.pid;
          try { tunnelProc.kill('SIGTERM'); } catch {}
          if (tPid) killProcessTreeSafe(tPid, spawnSyncImpl);
          tunnelProc = null;
        }
        const existing = detectExistingTailscaleFunnelInfo(port, spawnSyncImpl);
        const httpsPort = validatePort(data.httpsPort ?? existing?.httpsPort, 443, 443);
        const res = spawnSyncImpl(
          'tailscale',
          ['funnel', '--bg', `--https=${httpsPort}`, `http://127.0.0.1:${port}`],
          {
            env: cleanEnv,
            encoding: 'utf8',
            timeout: 12000,
            windowsHide: true,
            shell: false,
          }
        );
        const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
        const detected = detectExistingTailscaleFunnelInfo(port, spawnSyncImpl);
        const publicUrl = detected?.publicUrl || extractTunnelUrl(combined);
        if (res.status !== 0 && !publicUrl) {
          throw new Error(`tailscale funnel --bg failed: ${combined.slice(0, 400) || `exit ${res.status}`}`);
        }
        tunnelMeta = {
          running: Boolean(publicUrl),
          provider: 'tailscale',
          port,
          httpsPort: detected?.httpsPort ?? httpsPort,
          publicUrl,
          startedAt: new Date().toISOString(),
          logs: combined.slice(-4000),
        };
        return {
          ok: true,
          provider: 'tailscale',
          persistentBg: true,
          port,
          running: Boolean(publicUrl),
          publicUrl,
          agentMcpUrl: publicUrl ? `${publicUrl}/agent/mcp` : null,
          browserMcpUrl: publicUrl ? `${publicUrl}/browser/mcp` : null,
          logs: tunnelMeta.logs.slice(-2000),
        };
      }

      // Cloudflare Quick Tunnel or Named Tunnel (managed foreground child process)
      if (tunnelProc) {
        await stopTunnel({ port });
      }

      const namedToken = String(data.tunnelToken || '').trim();
      const namedPublicUrl = data.publicUrl ? validateHttpUrl(data.publicUrl, { requireHttps: true }) : null;
      if (provider === 'cloudflared-named' && !namedToken) {
        throw new Error('Cloudflare Named Tunnel requires a tunnel token.');
      }
      const args = provider === 'cloudflared-named'
        ? ['tunnel', '--no-autoupdate', 'run', '--token', namedToken]
        : ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`];
      const child = spawnImpl('cloudflared', args, {
        env: cleanEnv,
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      tunnelProc = child;
      tunnelMeta = {
        running: true,
        provider,
        port,
        httpsPort: 443,
        publicUrl: provider === 'cloudflared-named' ? namedPublicUrl : null,
        startedAt: new Date().toISOString(),
        logs: '',
      };

      const onData = chunk => {
        const text = chunk.toString('utf8');
        tunnelMeta.logs = appendLog(tunnelMeta.logs, text);
        if (!tunnelMeta.publicUrl) {
          const found = extractTunnelUrl(text);
          if (found) tunnelMeta.publicUrl = found;
        }
      };

      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      child.once('error', err => {
        tunnelMeta.logs = appendLog(tunnelMeta.logs, `\n[tunnel error: ${err.message}]\n`);
        tunnelMeta.running = false;
        if (tunnelProc === child) tunnelProc = null;
      });
      child.once('exit', code => {
        tunnelMeta.logs = appendLog(tunnelMeta.logs, `\n[tunnel exited with code ${code}]\n`);
        tunnelMeta.running = false;
        if (tunnelProc === child) tunnelProc = null;
      });

      for (let i = 0; i < 30; i++) {
        await new Promise(r => setTimeout(r, 400));
        if (tunnelMeta.publicUrl || !tunnelMeta.running) break;
      }

      return {
        ok: true,
        provider,
        port,
        running: tunnelMeta.running,
        publicUrl: tunnelMeta.publicUrl,
        agentMcpUrl: tunnelMeta.publicUrl ? `${tunnelMeta.publicUrl}/agent/mcp` : null,
        browserMcpUrl: tunnelMeta.publicUrl ? `${tunnelMeta.publicUrl}/browser/mcp` : null,
        logs: tunnelMeta.logs.slice(-2000),
      };
    },

    async stopTunnel(data = {}) {
      return await stopTunnel(data);
    },

    verifyTunnel(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const targetUrl = data.publicUrl || tunnelMeta.publicUrl || detectExistingTailscaleFunnel(port, spawnSyncImpl);
      if (!targetUrl) {
        throw new Error('No public HTTPS URL available to verify');
      }
      return verifyPublicGateway(targetUrl, fetchImpl);
    },

    async toggleRoute(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const res = await callGatewayAdmin(port, '/_admin/route/toggle', {
        route: data.route,
        enabled: data.enabled,
        leaseMinutes: data.leaseMinutes,
      });
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Gateway admin control unavailable (restart gateway to upgrade to v0.13.0)');
      }
      return res;
    },

    async restartUpstream(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const res = await callGatewayAdmin(port, '/_admin/upstream/restart', { route: data.route }, 15000);
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Failed to restart upstream');
      }
      return res;
    },

    async upsertUpstream(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const res = await callGatewayAdmin(port, '/_admin/upstreams/upsert', {
        route: data.route,
        name: data.name,
        command: data.command,
        args: data.args,
        cwd: data.cwd,
        defaultEnabled: data.defaultEnabled !== false,
        leaseMinutes: data.leaseMinutes,
      }, 10000);
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Failed to mount upstream MCP');
      }
      return res;
    },

    async removeUpstream(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const res = await callGatewayAdmin(port, '/_admin/upstreams/remove', { route: data.route }, 10000);
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Failed to remove upstream MCP');
      }
      return res;
    },

    async listSessions(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const res = await callGatewayAdmin(port, '/_admin/auth/sessions', {});
      if (!res || res.ok === false) {
        return { ok: true, available: false, sessions: [] };
      }
      return { ok: true, available: true, sessions: res.sessions || [] };
    },

    async revokeSessions(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const res = await callGatewayAdmin(port, '/_admin/auth/revoke', {
        clientId: data.clientId,
        all: Boolean(data.all),
        clearClients: Boolean(data.clearClients),
      });
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Gateway admin control unavailable');
      }
      return res;
    },

    async rotatePasscode(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const rawNew = String(data.newPasscode || '').trim();
      const validated = rawNew ? validatePasscode(rawNew) : undefined;
      const res = await callGatewayAdmin(port, '/_admin/auth/rotate-passcode', {
        newPasscode: validated,
        revokeExisting: data.revokeExisting !== false,
        clearClients: Boolean(data.clearClients),
      });
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Gateway admin control unavailable');
      }
      if (res.passcode) {
        gwMeta.passcode = res.passcode;
      }
      return res;
    },

    async triggerKillSwitch(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const active = data.active !== false;
      const adminRes = await callGatewayAdmin(port, '/_admin/kill-switch', {
        active,
        revokeSessions: data.revokeSessions !== false,
        stopTasks: data.stopTasks !== false,
      });
      let tunnelStopped = false;
      if (active && data.stopTunnel !== false) {
        const tsRes = await stopTunnel({ port });
        tunnelStopped = Boolean(tsRes.stopped);
      }
      if (!adminRes && !tunnelStopped) {
        throw new Error('Gateway admin control unavailable and no active tunnel was stopped');
      }
      return {
        ok: true,
        killSwitchActive: active,
        tunnelStopped,
        ...(adminRes || {}),
      };
    },

    async recentAudit(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const res = await callGatewayAdmin(port, '/_admin/audit/recent', {
        limit: data.limit ?? 30,
        route: data.route,
      });
      if (!res || res.ok === false) {
        return { ok: true, available: false, events: [] };
      }
      return { ok: true, available: true, events: res.events || [] };
    },

    async checkCompatibility(data = {}) {
      const publicUrl = await resolvePublicUrl(data);
      if (!publicUrl) {
        return {
          publicUrl: '',
          checkedAt: new Date().toISOString(),
          overallStatus: 'fail',
          checks: [{ id: 'public-url', label: 'Public URL', status: 'fail', detail: 'No configured public HTTPS URL is available.' }],
          cards: [],
        };
      }
      const result = await checkPlatformCompatibility({ publicUrl, fetchFn: fetchImpl, timeoutMs: data.timeoutMs });
      return { ...result, cards: buildPlatformCards(publicUrl) };
    },

    async oauthObservability(data = {}) {
      const publicUrl = await resolvePublicUrl(data);
      let isStandardHttpsPort = false;
      try {
        const parsed = new URL(publicUrl);
        isStandardHttpsPort = parsed.protocol === 'https:' && (!parsed.port || parsed.port === '443');
      } catch {}
      return {
        publicUrl,
        isStandardHttpsPort,
        recentEvents: readSanitizedAuditTimeline(join(home, '.local-browser-mcp', 'audit.jsonl'), 10),
        passcodeHint: '请在本地网关终端或 Sidecar 启动日志中查看 Local Passcode（API 不会返回明文密码）',
      };
    },

    async switchWorkspace(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const id = String(data.id || '').trim();
      if (!id) throw new Error('Workspace id is required');
      const res = await callGatewayAdmin(port, '/_admin/workspaces/switch', { id });
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Failed to switch workspace');
      }
      if (res.activeWorkspace?.path) gwMeta.workspace = res.activeWorkspace.path;
      return res;
    },

    async upsertWorkspace(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const wsPath = validateWorkspaceDir(data.path);
      let id = String(data.id || '').trim().toLowerCase();
      if (!id) {
        const base = basename(wsPath).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
        id = (base || 'workspace').slice(0, 40);
      }
      const policy = ['read-only', 'code-edit', 'full-cli'].includes(data.policy) ? data.policy : 'full-cli';
      const res = await callGatewayAdmin(port, '/_admin/workspaces/upsert', {
        id,
        label: String(data.label || '').trim() || undefined,
        path: wsPath,
        policy,
        activate: data.activate !== false,
      });
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Failed to save workspace');
      }
      if (res.workspace?.path && data.activate !== false) {
        gwMeta.workspace = res.workspace.path;
      }
      return res;
    },

    async removeWorkspace(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const id = String(data.id || '').trim();
      if (!id) throw new Error('Workspace id is required');
      const res = await callGatewayAdmin(port, '/_admin/workspaces/remove', { id });
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Failed to remove workspace');
      }
      return res;
    },

    async autostart(data = {}) {
      const action = String(data.action || 'status').toLowerCase();
      if (!['status', 'install', 'uninstall'].includes(action)) {
        throw new Error(`Unsupported autostart action: ${action}`);
      }
      const res = await runCli(['gateway', 'autostart', action, '--json'], 12000);
      const raw = (res.stdout || res.stderr || '').trim();
      try {
        const parsed = JSON.parse(raw);
        if (parsed.ok === false) {
          throw new Error(parsed.error?.message || 'Autostart command failed');
        }
        return { ok: true, ...(parsed.data || parsed) };
      } catch (err) {
        if (err instanceof Error && err.message !== 'Autostart command failed' && !raw.startsWith('{')) {
          throw new Error(raw || err.message);
        }
        throw err;
      }
    },

    async updateAgentSettings(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const mode = data.toolAnnotationMode === 'trusted' ? 'trusted' : 'strict';
      const res = await callGatewayAdmin(port, '/_admin/agent/settings', { toolAnnotationMode: mode });
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Gateway admin control unavailable');
      }
      return res;
    },

    async updateNotifier(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const res = await callGatewayAdmin(port, '/_admin/notifier/update', {
        enabled: Boolean(data.enabled),
        webhookKind: data.webhookKind,
        webhookUrl: data.webhookUrl,
        telegramChatId: data.telegramChatId,
        desktopToast: Boolean(data.desktopToast),
      });
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Gateway admin control unavailable');
      }
      return res;
    },

    async testNotifier(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const res = await callGatewayAdmin(port, '/_admin/notifier/test', {}, 10000);
      if (!res || res.ok === false) {
        throw new Error(res?.error || 'Gateway admin control unavailable');
      }
      return res;
    },

    async pickFolder(data = {}) {
      const initial = typeof data.initialPath === 'string' && existsSync(data.initialPath.trim())
        ? data.initialPath.trim()
        : '';
      const runPicker = (cmd, args) => new Promise((resolvePromise) => {
        const child = spawnImpl(cmd, args, { windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout?.on('data', (d) => { out += d.toString('utf8'); });
        child.on('error', () => resolvePromise({ ok: false, cancelled: true, path: '' }));
        child.on('close', (code) => {
          const picked = out.trim();
          if (code === 0 && picked) {
            resolvePromise({ ok: true, cancelled: false, path: picked });
          } else {
            resolvePromise({ ok: true, cancelled: true, path: '' });
          }
        });
      });

      if (platform === 'win32') {
        const psScript = [
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
          'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
          '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
          '$dlg.Description = "Select Workspace Directory"',
          '$dlg.UseDescriptionForTitle = $true',
          '$dlg.ShowNewFolderButton = $true',
          ...(initial ? [`$dlg.SelectedPath = '${initial.replace(/'/g, "''")}'`] : []),
          '$top = New-Object System.Windows.Forms.Form',
          '$top.TopMost = $true',
          'if ($dlg.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }',
          '$top.Dispose()',
        ].join('; ');
        return runPicker('powershell', ['-NoProfile', '-STA', '-Command', psScript]);
      }
      if (platform === 'darwin') {
        return runPicker('osascript', ['-e', 'POSIX path of (choose folder with prompt "Select Workspace Directory")']);
      }
      const zRes = await runPicker('zenity', ['--file-selection', '--directory', '--title=Select Workspace Directory']);
      if (zRes.ok) return zRes;
      return runPicker('kdialog', ['--getexistingdirectory', initial || homedir()]);
    },

    async listAdapters() {
      const res = await runCli(['adapter', 'list', '--json'], 10000);
      const raw = (res.stdout || '').trim();
      try {
        const parsed = JSON.parse(raw);
        return { ok: true, adapters: parsed.data?.adapters || parsed.adapters || [] };
      } catch {
        return { ok: true, adapters: [] };
      }
    },

    detectTools() {
      return {
        ok: true,
        tools: detectLocalTools(spawnSyncImpl),
      };
    },

    clipboardCopy(data = {}) {
      return copyToSystemClipboard(data.text, spawnSyncImpl);
    },

    async connectDevMode(data = {}) {
      const port = validatePort(data.port ?? gwMeta.port, 8768, 1024);
      const detectedBase = tunnelMeta.publicUrl || detectExistingTailscaleFunnel(port, spawnSyncImpl);
      const rawUrl = String(data.mcpUrl || (detectedBase ? `${detectedBase}/agent/mcp` : '')).trim();
      const mcpUrl = validateHttpUrl(rawUrl, { requireHttps: true });
      const passcode = String(data.passcode || gwMeta.passcode || readPersistedPasscodeSafe(home) || '').trim();
      const appName = String(data.appName || '').trim().slice(0, 64);

      const args = ['devmode-connect', '--url', mcpUrl, '--json'];
      if (passcode) args.push('--passcode', passcode);
      if (appName) args.push('--app-name', appName);

      const activePorts = discoverDevToolsActivePorts(home, env);
      const chromePort = activePorts.find(p => p.channel === 'chrome');
      if (chromePort?.wsUrl) {
        args.push('--cdp-url', chromePort.wsUrl);
      }

      const res = await runCli(args, 75000);
      const raw = (res.stdout || res.stderr || '').trim();
      try {
        return JSON.parse(raw);
      } catch {
        return { ok: false, error: raw || 'Unexpected devmode-connect output', steps: [] };
      }
    },

    async askGemini(data = {}) {
      const prompt = String(data.prompt || '').trim();
      if (!prompt) {
        throw new Error('Prompt cannot be empty');
      }
      const args = ['ask', prompt, '--json'];
      if (data.closeTab !== false) args.push('--close');
      const activePorts = discoverDevToolsActivePorts(home, env);
      const chromePort = activePorts.find(p => p.channel === 'chrome');
      if (chromePort?.wsUrl) {
        args.push('--channel', 'chrome', '--cdp-url', chromePort.wsUrl);
      }
      const res = await runCli(args, 120000);
      const raw = res.stdout.trim();
      try {
        return { ok: true, result: JSON.parse(raw) };
      } catch {
        return { ok: true, result: { answer: raw || res.stderr.trim() } };
      }
    },

    shutdown() {
      // Only terminate foreground processes spawned by THIS Sidecar; keep persistent Tailscale --bg intact
      if (tunnelProc) {
        const tPid = tunnelProc.pid;
        try { tunnelProc.kill('SIGTERM'); } catch {}
        if (tPid) killProcessTreeSafe(tPid, spawnSyncImpl);
        tunnelProc = null;
      }
      if (gwProc) {
        const gPid = gwProc.pid;
        try { gwProc.kill('SIGTERM'); } catch {}
        if (gPid) killProcessTreeSafe(gPid, spawnSyncImpl);
        gwProc = null;
      }
    },
  };
  return service;
}

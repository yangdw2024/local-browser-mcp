import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  copyToSystemClipboard,
  createHubService,
  detectLocalTools,
  discoverDevToolsActivePorts,
  extractTunnelUrl,
  probeCdp,
  stripProxyEnv,
  validateHttpUrl,
  validatePasscode,
  validatePort,
  validateWorkspaceDir,
  verifyPublicGateway,
} from '../agy-local-browser/sidecars/local_browser_hub/hub_service.mjs';
import { startServer } from '../agy-local-browser/sidecars/local_browser_hub/server.mjs';
import { createSidecarHtml } from '../agy-local-browser/sidecars/local_browser_hub/ui.mjs';
import {
  buildPlatformCards,
  checkPlatformCompatibility,
  normalizePublicUrl,
  sanitizeAuditEvents,
} from '../agy-local-browser/sidecars/local_browser_hub/compatibility.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const PLUGIN_ROOT = resolve(__dirname, '../agy-local-browser');

const ALLOWED_PLUGIN_KEYS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'suggestedPrompts',
  'author',
  'homepage',
  'repository',
  'disabled',
]);

async function findFreePort() {
  return await new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(err => (err ? reject(err) : resolvePort(port)));
    });
  });
}

test('manifest schema, MCP config, assets, and version sync match package.json', () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  const plugin = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'plugin.json'), 'utf8'));
  const sidecar = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'sidecars/local_browser_hub/sidecar.json'), 'utf8'));
  const mcp = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'mcp_config.json'), 'utf8'));
  const mcpServerTs = readFileSync(join(REPO_ROOT, 'src/mcp-server.ts'), 'utf8');

  for (const key of Object.keys(plugin)) {
    assert.ok(ALLOWED_PLUGIN_KEYS.has(key), `Unexpected plugin.json field: ${key}`);
  }
  assert.equal(plugin.name, 'agy-local-browser');
  assert.equal(plugin.version, pkg.version);
  assert.match(mcpServerTs, new RegExp(`PACKAGE_VERSION\\s*=\\s*"${pkg.version.replace(/\./g, '\\.')}"`));
  assert.ok(existsSync(join(PLUGIN_ROOT, plugin.logo)));
  assert.ok(existsSync(join(PLUGIN_ROOT, 'skills/gemini-local-control/SKILL.md')));
  assert.equal(sidecar.command, 'node');
  assert.deepEqual(sidecar.args, ['server.mjs']);
  assert.equal(sidecar.ui_config.views[0].entrypoint, 'SIDECAR_UI_ENTRYPOINT_AUX_PANE');
  assert.ok(mcp.mcpServers['local-browser']);
});

test('validators enforce HTTPS, port bounds, passcode policy, and proxy stripping', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-lbm-ws-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  assert.equal(validateWorkspaceDir(dir), resolve(dir));
  assert.throws(() => validateWorkspaceDir(join(dir, 'does-not-exist')));

  assert.equal(validatePort('8768', 8768, 1024), 8768);
  assert.throws(() => validatePort('80', 8768, 1024));
  assert.throws(() => validatePort('99999', 8768, 1));

  assert.equal(validateHttpUrl('https://demo.trycloudflare.com/', { requireHttps: true }), 'https://demo.trycloudflare.com');
  assert.throws(() => validateHttpUrl('http://demo.trycloudflare.com', { requireHttps: true }));
  assert.throws(() => validateHttpUrl('javascript:alert(1)'));

  const autoCode = validatePasscode('');
  assert.ok(autoCode.length >= 8);
  assert.equal(validatePasscode('safe_Code-123'), 'safe_Code-123');
  assert.throws(() => validatePasscode('bad;whoami'));
  assert.throws(() => validatePasscode('123'));

  const cleaned = stripProxyEnv({
    PATH: '/usr/bin',
    HTTP_PROXY: 'http://127.0.0.1:7897',
    HTTPS_PROXY: 'http://127.0.0.1:7897',
    ALL_PROXY: 'socks5://127.0.0.1:7897',
    http_proxy: 'http://127.0.0.1:7897',
  });
  assert.equal(cleaned.PATH, '/usr/bin');
  assert.equal(cleaned.HTTP_PROXY, undefined);
  assert.equal(cleaned.HTTPS_PROXY, undefined);
  assert.equal(cleaned.ALL_PROXY, undefined);
  assert.equal(cleaned.http_proxy, undefined);

  assert.equal(
    extractTunnelUrl('INF | https://alpha-beta-123.trycloudflare.com |'),
    'https://alpha-beta-123.trycloudflare.com'
  );
  assert.equal(
    extractTunnelUrl('Serving on https://my-box.tailnet.ts.net'),
    'https://my-box.tailnet.ts.net'
  );
});

test('CDP probe, public OAuth self-check, and CLI tool matrix work cleanly', async () => {
  const cdp = await probeCdp(9222, async url => {
    if (url.endsWith('/json/version')) return { Browser: 'Chrome/136.0' };
    if (url.endsWith('/json/list')) {
      return [
        { id: '1', type: 'page', title: 'Gemini', url: 'https://gemini.google.com/devmode' },
        { id: '2', type: 'worker', title: 'bg', url: 'https://gemini.google.com/w.js' },
      ];
    }
    return null;
  });
  assert.equal(cdp.online, true);
  assert.equal(cdp.tabs.length, 1);
  assert.equal(cdp.tabs[0].isGemini, true);

  const check = await verifyPublicGateway('https://demo.trycloudflare.com', async url => {
    if (url.endsWith('/.well-known/oauth-authorization-server')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code_challenge_methods_supported: ['S256'],
          registration_endpoint: 'https://demo.trycloudflare.com/oauth/register',
        }),
      };
    }
    if (url.endsWith('/_admin/status')) {
      return { ok: false, status: 404, headers: { get: () => '' } };
    }
    return {
      ok: false,
      status: 401,
      headers: { get: k => (k.toLowerCase() === 'www-authenticate' ? 'Bearer realm="mcp"' : '') },
    };
  });
  assert.equal(check.readyForGemini, true);
  assert.equal(check.agentMcpUrl, 'https://demo.trycloudflare.com/agent/mcp');

  const tools = detectLocalTools((_cmd, args) => ({
    status: args[0] === 'codex' || args[0] === 'agy' ? 0 : 1,
    stdout: args[0] === 'codex' ? '/usr/local/bin/codex\n' : args[0] === 'agy' ? '/usr/local/bin/agy\n' : '',
  }));
  assert.equal(tools.find(t => t.name === 'codex')?.available, true);
  assert.equal(tools.find(t => t.name === 'agy')?.available, true);
  assert.equal(tools.find(t => t.name === 'claude')?.available, false);

  let clipInput = '';
  const clipRes = copyToSystemClipboard('https://demo.ts.net:8443/agent/mcp', (bin, _args, opts) => {
    clipInput = opts.input;
    assert.equal(opts.shell, false);
    return { status: 0, stdout: '', stderr: '' };
  });
  assert.equal(clipRes.ok, true);
  assert.equal(clipInput, 'https://demo.ts.net:8443/agent/mcp');
  assert.throws(() => copyToSystemClipboard(''));
  assert.ok(Array.isArray(discoverDevToolsActivePorts()));
});

test('platform compatibility passes on 443 and detects non-standard port, issuer, CORS, and scope failures', async () => {
  const makeFetch = ({ issuer = 'https://demo.example', cors = '*', scope = true } = {}) => async (url, init = {}) => {
    const method = init.method || 'GET';
    const headers = {
      get(name) {
        if (name.toLowerCase() === 'www-authenticate') return scope ? 'Bearer resource_metadata="https://demo.example/.well-known/oauth-protected-resource/agent/mcp", scope="mcp"' : 'Bearer resource_metadata="https://demo.example/.well-known/oauth-protected-resource/agent/mcp"';
        if (name.toLowerCase() === 'access-control-allow-origin') return cors;
        return '';
      },
    };
    if (url.endsWith('/agent/mcp') && method === 'POST') return { status: 401, headers };
    if (url.endsWith('/oauth-authorization-server') && method === 'GET') return {
      status: 200,
      headers,
      json: async () => ({ issuer, client_id_metadata_document_supported: true, registration_endpoint: `${issuer}/oauth/register` }),
    };
    return { status: 204, headers };
  };

  const pass = await checkPlatformCompatibility({ publicUrl: ' https://demo.example:443/ ', fetchFn: makeFetch() });
  assert.equal(normalizePublicUrl('https://demo.example:443/'), 'https://demo.example');
  assert.equal(pass.overallStatus, 'pass');
  assert.equal(pass.checks.find(check => check.id === 'https-port').status, 'pass');

  const nonStandard = await checkPlatformCompatibility({ publicUrl: 'https://demo.example:8443', fetchFn: makeFetch({ issuer: 'https://demo.example:8443' }) });
  assert.equal(nonStandard.checks.find(check => check.id === 'https-port').status, 'warn');

  const issuerMismatch = await checkPlatformCompatibility({ publicUrl: 'https://demo.example', fetchFn: makeFetch({ issuer: 'https://other.example' }) });
  assert.equal(issuerMismatch.checks.find(check => check.id === 'issuer-match').status, 'fail');

  const missingCors = await checkPlatformCompatibility({ publicUrl: 'https://demo.example', fetchFn: makeFetch({ cors: '' }) });
  assert.equal(missingCors.checks.find(check => check.id === 'metadata-cors').status, 'warn');

  const missingScope = await checkPlatformCompatibility({ publicUrl: 'https://demo.example', fetchFn: makeFetch({ scope: false }) });
  assert.equal(missingScope.checks.find(check => check.id === 'mcp-challenge').status, 'warn');
});

test('platform cards use exact clean MCP URLs', () => {
  const cards = buildPlatformCards(' https://demo.example:8443/ ');
  assert.equal(cards.length, 4);
  for (const card of cards) {
    assert.equal(card.url, 'https://demo.example/agent/mcp');
    assert.doesNotMatch(card.url, /:443|:8443/);
  }
});

test('audit sanitization keeps only safe recent OAuth/discovery/MCP fields', () => {
  const raw = [
    JSON.stringify({ ts: '2026-12-31T00:00:00.000Z', route: '/oauth/authorize?code=secret-code', method: 'GET', status: 302, durationMs: 4, outcome: 'ok', token: 'token-secret', passcode: 'pass-secret', headers: { authorization: 'Bearer secret' }, secretField: 'drop-me' }),
    JSON.stringify({ ts: '2026-12-31T00:00:01.000Z', route: '/not-relevant?token=drop', method: 'GET', status: 200, durationMs: 1, token: 'drop' }),
    JSON.stringify({ timestamp: '2026-12-31T00:00:02.000Z', url: 'https://demo.example/agent/mcp?authorization=drop', method: 'post', status: 401, durationMs: 9, ok: false, cookies: 'drop', authorization: 'drop' }),
  ];
  const events = sanitizeAuditEvents(raw, 10);
  assert.equal(events.length, 2);
  assert.deepEqual(Object.keys(events[0]), ['ts', 'route', 'method', 'status', 'durationMs', 'outcome']);
  assert.equal(events[0].route, '/oauth/authorize');
  assert.equal(events[1].route, '/agent/mcp');
  assert.equal(events[1].outcome, 'fail');
  assert.doesNotMatch(JSON.stringify(events), /secret|token|passcode|authorization|cookie|drop-me/i);
});

test('sidecar inline UI script compiles cleanly and uses isolated --lbm-* CSS variables', () => {
  const html = createSidecarHtml();
  assert.ok(html.includes('--lbm-muted:'));
  assert.ok(html.includes('<div class="app">'));
  const marker = '<script src="/preload.js"></script>\n<script>';
  const start = html.indexOf(marker);
  assert.ok(start >= 0);
  const scriptStart = start + marker.length;
  const scriptEnd = html.lastIndexOf('</script>');
  assert.ok(scriptEnd > scriptStart);
  assert.doesNotThrow(() => new Function(html.slice(scriptStart, scriptEnd)));
});

test('startServer fails closed without ANTIGRAVITY_SIDECAR_UI_TOKEN', async () => {
  let loaded = false;
  const started = await startServer({
    env: {},
    loadSdk: async () => {
      loaded = true;
      throw new Error('must not load sdk');
    },
  });
  assert.equal(started, null);
  assert.equal(loaded, false);
});

test('startServer enforces POST-only 405 and token auth with mock or real sidecar_sdk', async t => {
  const localSdkPath = join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs');
  if (!existsSync(localSdkPath)) {
    const routes = new Map();
    class MockResponse {
      constructor(body, init) {
        this.body = body;
        this.status = init.status;
        this.headers = init.headers;
      }
    }
    class MockSidecarApp {
      page(path, fn) { routes.set(`PAGE:${path}`, fn); }
      api(path, fn, method) { routes.set(`${method}:${path}`, fn); }
      async run() {}
      async close() {}
    }
    const started = await startServer({
      env: { ANTIGRAVITY_SIDECAR_UI_TOKEN: 'test-token' },
      loadSdk: async () => ({ SidecarApp: MockSidecarApp, Response: MockResponse }),
    });
    assert.ok(started?.app);
    assert.equal(routes.get('GET:/api/health')().status, 405);
    const h = await routes.get('POST:/api/health')({});
    assert.equal(h.ok, true);
    assert.equal(h.plugin, 'agy-local-browser');
    return;
  }

  const port = await findFreePort();
  const token = 'test-lbm-token-67890';
  const prevEnv = {
    ANTIGRAVITY_SIDECAR_UI_TOKEN: process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN,
    ANTIGRAVITY_SIDECAR_WEB_PORT: process.env.ANTIGRAVITY_SIDECAR_WEB_PORT,
    ANTIGRAVITY_LS_ADDRESS: process.env.ANTIGRAVITY_LS_ADDRESS,
    ANTIGRAVITY_CSRF_TOKEN: process.env.ANTIGRAVITY_CSRF_TOKEN,
  };
  process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN = token;
  process.env.ANTIGRAVITY_SIDECAR_WEB_PORT = String(port);
  process.env.ANTIGRAVITY_LS_ADDRESS = '127.0.0.1:1';
  process.env.ANTIGRAVITY_CSRF_TOKEN = 'test-csrf-token';

  const started = await startServer({
    env: process.env,
    loadSdk: () => import(pathToFileURL(localSdkPath).href),
    service: createHubService({ env: process.env }),
  });

  t.after(async () => {
    started?.service?.shutdown();
    try { await started?.app?.close(); } catch {}
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const base = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(`${base}/api/health`)).status, 405);
  assert.equal((await fetch(`${base}/api/health`, { method: 'POST', body: '{}' })).status, 401);

  const okRes = await fetch(`${base}/api/health`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': token },
    body: '{}',
  });
  assert.equal(okRes.status, 200);
  const body = await okRes.json();
  assert.equal(body.ok, true);
  assert.equal(body.plugin, 'agy-local-browser');

  const toolsRes = await fetch(`${base}/api/tools/detect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': token },
    body: '{}',
  });
  assert.equal(toolsRes.status, 200);
  const toolsBody = await toolsRes.json();
  assert.equal(toolsBody.ok, true);
  assert.ok(Array.isArray(toolsBody.tools));
  assert.ok(toolsBody.tools.some(x => x.name === 'node' && x.available === true));

  // v0.13.0 UI contains explicit ON/OFF status banners, masked passcode input, route matrix, and Kill Switch
  const html = createSidecarHtml();
  assert.match(html, /id="gwBanner"/);
  assert.match(html, /id="tunnelBanner"/);
  assert.match(html, /id="killSwitchBtn"/);
  assert.match(html, /id="routeMatrix"/);
  assert.match(html, /id="gwPasscode" type="password"/);
  assert.match(html, /id="sessionsDrawer"/);
  assert.match(html, /id="auditDrawer"/);
  assert.match(html, /id="wsSelect"/);
  assert.match(html, /id="autostartToggleBtn"/);
  assert.match(html, /id="trustModeBtn"/);
  assert.match(html, /id="notifierDrawer"/);
  assert.match(html, /id="adaptersList"/);
  assert.match(html, /id="mountMcpDrawer"/);
});

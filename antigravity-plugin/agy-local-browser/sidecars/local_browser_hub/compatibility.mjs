import { existsSync, readFileSync } from 'node:fs';

const EVENT_ROUTES = ['/oauth/', '/.well-known/', '/agent/mcp', '/browser/mcp', '/mcp'];
const SAFE_EVENT_KEYS = ['ts', 'route', 'method', 'status', 'durationMs', 'outcome'];

export function normalizePublicUrl(rawUrl) {
  const value = String(rawUrl ?? '').trim();
  if (!value) return '';
  try {
    const url = new URL(value);
    url.hash = '';
    if (url.protocol === 'https:' && url.port === '443') url.port = '';
    url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString().replace(/\/$/, '');
  } catch {
    return value.replace(/\/+$/, '');
  }
}

function statusOf(value, fallback = 'fail') {
  return value === 'pass' || value === 'warn' || value === 'fail' ? value : fallback;
}

function overallStatus(checks) {
  if (checks.some(check => check.status === 'fail')) return 'fail';
  if (checks.some(check => check.status === 'warn')) return 'warn';
  return 'pass';
}

async function request(fetchFn, url, method, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { method, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function responseHeaders(response) {
  return response?.headers || new Headers();
}

function header(response, name) {
  const headers = responseHeaders(response);
  return typeof headers.get === 'function' ? String(headers.get(name) || '') : String(headers[name] || '');
}

async function jsonBody(response) {
  if (!response || typeof response.json !== 'function') return null;
  try { return await response.json(); } catch { return null; }
}

export async function checkPlatformCompatibility({ publicUrl, fetchFn = fetch, timeoutMs = 4000 } = {}) {
  const normalized = normalizePublicUrl(publicUrl);
  const checks = [];
  let parsed = null;
  try { parsed = new URL(normalized); } catch {}

  if (!parsed || parsed.protocol !== 'https:') {
    checks.push({ id: 'https-port', label: 'Standard HTTPS port', status: 'fail', detail: 'A valid HTTPS public URL is required.' });
  } else if (parsed.port && parsed.port !== '443') {
    checks.push({ id: 'https-port', label: 'Standard HTTPS port', status: 'warn', detail: `HTTPS is using non-standard port :${parsed.port}.` });
  } else {
    checks.push({ id: 'https-port', label: 'Standard HTTPS port', status: 'pass', detail: 'HTTPS uses the standard port 443.' });
  }

  if (!parsed || parsed.protocol !== 'https:') {
    checks.push({ id: 'mcp-challenge', label: 'MCP OAuth challenge', status: 'fail', detail: 'Skipped because the public URL is invalid or not HTTPS.' });
    checks.push({ id: 'metadata-cors', label: 'Discovery CORS', status: 'fail', detail: 'Skipped because the public URL is invalid or not HTTPS.' });
    checks.push({ id: 'oauth-metadata', label: 'OAuth metadata capabilities', status: 'fail', detail: 'Skipped because the public URL is invalid or not HTTPS.' });
    checks.push({ id: 'issuer-match', label: 'OAuth issuer match', status: 'fail', detail: 'Skipped because the public URL is invalid or not HTTPS.' });
    return { publicUrl: normalized, checkedAt: new Date().toISOString(), overallStatus: overallStatus(checks), checks };
  }

  const mcpUrl = `${normalized}/agent/mcp`;
  const protectedResourceUrl = `${normalized}/.well-known/oauth-protected-resource/agent/mcp`;
  const authorizationServerUrl = `${normalized}/.well-known/oauth-authorization-server`;
  let challenge = null;
  let authorizationMetadata = null;

  try {
    challenge = await request(fetchFn, mcpUrl, 'POST', timeoutMs);
    const wwwAuthenticate = header(challenge, 'www-authenticate');
    const validChallenge = challenge?.status === 401 && /resource_metadata\s*=/.test(wwwAuthenticate) && /scope\s*=/.test(wwwAuthenticate);
    checks.push({
      id: 'mcp-challenge',
      label: 'MCP OAuth challenge',
      status: validChallenge ? 'pass' : (challenge?.status === 401 ? 'warn' : 'fail'),
      detail: validChallenge ? 'POST /agent/mcp returns a standards-compatible 401 challenge.' : 'Expected 401 with resource_metadata= and scope= in WWW-Authenticate.',
    });
  } catch (error) {
    checks.push({ id: 'mcp-challenge', label: 'MCP OAuth challenge', status: 'fail', detail: `Request failed: ${error?.message || 'unavailable'}` });
  }

  const discoveryUrls = [protectedResourceUrl, authorizationServerUrl];
  const discoveryResults = [];
  for (const url of discoveryUrls) {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      try {
        const response = await request(fetchFn, url, method, timeoutMs);
        discoveryResults.push({ response, method, url });
      } catch (error) {
        discoveryResults.push({ error, method, url });
      }
    }
  }
  const badDiscovery = discoveryResults.filter(item => item.error || ![200, 204].includes(item.response?.status) || header(item.response, 'access-control-allow-origin') !== '*');
  checks.push({
    id: 'metadata-cors',
    label: 'Discovery CORS',
    status: badDiscovery.length === 0 ? 'pass' : (badDiscovery.some(item => item.error || ![200, 204].includes(item.response?.status)) ? 'fail' : 'warn'),
    detail: badDiscovery.length === 0 ? 'GET, HEAD, and OPTIONS discovery endpoints return 200/204 with wildcard CORS.' : `${badDiscovery.length} discovery response(s) need a 200/204 status and Access-Control-Allow-Origin: *.`
  });

  try {
    const metadataResponse = discoveryResults.find(item => item.url === authorizationServerUrl && item.method === 'GET')?.response;
    authorizationMetadata = await jsonBody(metadataResponse);
  } catch {}
  const hasCimd = authorizationMetadata?.client_id_metadata_document_supported === true;
  const hasDcr = typeof authorizationMetadata?.registration_endpoint === 'string' && authorizationMetadata.registration_endpoint.length > 0;
  checks.push({
    id: 'oauth-metadata',
    label: 'OAuth metadata capabilities',
    status: hasCimd && hasDcr ? 'pass' : 'fail',
    detail: hasCimd && hasDcr ? 'Authorization metadata advertises CIMD and DCR.' : 'Authorization metadata must advertise CIMD and registration_endpoint (DCR).'
  });

  const issuer = normalizePublicUrl(authorizationMetadata?.issuer);
  const issuerMatches = Boolean(issuer && issuer === normalized);
  checks.push({
    id: 'issuer-match',
    label: 'OAuth issuer match',
    status: issuerMatches ? 'pass' : 'fail',
    detail: issuerMatches ? 'The metadata issuer exactly matches the normalized public URL.' : 'The metadata issuer does not exactly match the normalized public URL.'
  });
  return { publicUrl: normalized, checkedAt: new Date().toISOString(), overallStatus: overallStatus(checks), checks };
}

function cardUrl(publicUrl) {
  const clean = normalizePublicUrl(publicUrl).replace(/:\d+$/, '');
  return `${clean}/agent/mcp`;
}

export function buildPlatformCards(publicUrl) {
  const url = cardUrl(publicUrl);
  return [
    { platform: 'ChatGPT Web (CIMD/DCR)', url, authMode: 'OAuth 2.1 · CIMD/DCR', scopes: 'mcp:read mcp:write', note: 'Add the HTTPS /agent/mcp URL; ChatGPT discovers client metadata and registers dynamically.' },
    { platform: 'Gemini', url, authMode: 'OAuth 2.1 · passcode bootstrap', scopes: 'mcp:read mcp:write', note: 'Use the HTTPS /agent/mcp URL and complete the local OAuth consent flow.' },
    { platform: 'Claude', url, authMode: 'OAuth 2.1 · browser authorization', scopes: 'mcp:read mcp:write', note: 'Add the HTTPS /agent/mcp URL, then authorize in the browser window.' },
    { platform: 'Codex', url, authMode: 'OAuth 2.1 · CIMD/DCR', scopes: 'mcp:read mcp:write', note: 'Register the HTTPS /agent/mcp endpoint and allow dynamic client registration.' },
  ];
}

function eventRoute(raw) {
  const value = String(raw ?? '');
  try { return new URL(value, 'http://local.invalid').pathname || ''; } catch { return value.split('?')[0].split('#')[0]; }
}

function isRelevantRoute(route) {
  return EVENT_ROUTES.some(prefix => route === prefix.slice(0, -1) || route.startsWith(prefix));
}

export function sanitizeAuditEvents(rawLines, limit = 10) {
  const lines = Array.isArray(rawLines) ? rawLines : String(rawLines ?? '').split(/\r?\n/);
  const safe = [];
  for (const line of lines) {
    if (!String(line).trim()) continue;
    try {
      const event = JSON.parse(line);
      const route = eventRoute(event.route ?? event.path ?? event.url);
      if (!isRelevantRoute(route)) continue;
      const clean = {
        ts: event.ts ?? event.timestamp ?? event.time ?? null,
        route,
        method: String(event.method ?? '').toUpperCase(),
        status: Number.isFinite(Number(event.status)) ? Number(event.status) : null,
        durationMs: Number.isFinite(Number(event.durationMs)) ? Number(event.durationMs) : null,
        outcome: typeof event.outcome === 'string' ? event.outcome : (event.ok === true ? 'pass' : event.ok === false ? 'fail' : ''),
      };
      safe.push(Object.fromEntries(SAFE_EVENT_KEYS.map(key => [key, clean[key]])));
    } catch {
      // Ignore malformed or non-JSON audit lines.
    }
  }
  const count = Math.max(0, Number.parseInt(limit, 10) || 0);
  return safe.slice(-count);
}

export function readSanitizedAuditTimeline(auditPath, limit = 10) {
  if (!auditPath || !existsSync(auditPath)) return [];
  try {
    const lines = readFileSync(auditPath, 'utf8').split(/\r?\n/);
    return sanitizeAuditEvents(lines.slice(-Math.max(20, Number(limit) * 4)), limit);
  } catch {
    return [];
  }
}

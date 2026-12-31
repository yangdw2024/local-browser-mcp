import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHubService } from './hub_service.mjs';
import { createSidecarHtml } from './ui.mjs';

function installEpipeGuard(proc = process) {
  const isEpipe = err => err?.code === 'EPIPE';
  for (const stream of [proc.stdout, proc.stderr]) {
    stream?.on?.('error', err => {
      if (!isEpipe(err)) throw err;
    });
  }
}

function startSelfReloadWatcher(directory, onChanged) {
  const pluginDirectory = resolve(directory, '../..');
  const snapshot = () => {
    try {
      const files = readdirSync(directory).filter(n => /\.(mjs|js|json)$/.test(n)).sort();
      return JSON.stringify([
        ...files.map(n => join(directory, n)),
        join(pluginDirectory, 'plugin.json'),
        join(pluginDirectory, 'mcp_config.json'),
      ].filter(f => existsSync(f)).map(f => {
        const st = statSync(f);
        return [f, st.mtimeMs, st.size];
      }));
    } catch {
      return null;
    }
  };
  let baseline = snapshot();
  let pendingSig = null;
  let pendingSince = 0;
  const timer = setInterval(() => {
    const current = snapshot();
    if (!current) return;
    if (!baseline) {
      baseline = current;
      return;
    }
    if (current !== baseline) {
      if (current !== pendingSig) {
        pendingSig = current;
        pendingSince = Date.now();
      } else if (Date.now() - pendingSince >= 1500) {
        clearInterval(timer);
        onChanged();
      }
    } else {
      pendingSig = null;
      pendingSince = 0;
    }
  }, 800);
  timer.unref?.();
  return () => clearInterval(timer);
}

export async function startServer({
  loadSdk = () => import('sidecar_sdk'),
  env = process.env,
  service = null,
} = {}) {
  // SidecarApp skips token validation when ANTIGRAVITY_SIDECAR_UI_TOKEN is absent.
  // Fail closed so the gateway/browser control plane never listens unauthenticated.
  if (!env.ANTIGRAVITY_SIDECAR_UI_TOKEN?.trim()) {
    console.error('[agy-local-browser] sidecar UI disabled: missing ANTIGRAVITY_SIDECAR_UI_TOKEN');
    return null;
  }

  const { SidecarApp, Response } = await loadSdk();
  const app = new SidecarApp();
  const activeService = service || createHubService({ env });

  const registerPostOnly = (path, handler) => {
    app.api(path, () => new Response(JSON.stringify({ ok: false, error: 'method_not_allowed' }), {
      status: 405,
      contentType: 'application/json',
      headers: { Allow: 'POST' },
    }), 'GET');
    app.api(path, async data => {
      try {
        return await handler(data || {});
      } catch (err) {
        return { ok: false, error: err?.message || 'request_failed' };
      }
    }, 'POST');
  };

  app.page('/', () => createSidecarHtml());

  registerPostOnly('/api/health', () => activeService.health());
  registerPostOnly('/api/browser/status', data => activeService.browserStatus(data));
  registerPostOnly('/api/browser/preferences', data => activeService.updateBrowserPreferences(data));
  registerPostOnly('/api/browser/launch', data => activeService.launchBrowser(data));
  registerPostOnly('/api/security/update', data => activeService.updateSecurity(data));
  registerPostOnly('/api/gateway/status', data => activeService.gatewayStatus(data));
  registerPostOnly('/api/gateway/start', data => activeService.startGateway(data));
  registerPostOnly('/api/gateway/stop', data => activeService.stopGateway(data));
  registerPostOnly('/api/gateway/route/toggle', data => activeService.toggleRoute(data));
  registerPostOnly('/api/gateway/upstream/restart', data => activeService.restartUpstream(data));
  registerPostOnly('/api/gateway/upstream/upsert', data => activeService.upsertUpstream(data));
  registerPostOnly('/api/gateway/upstream/remove', data => activeService.removeUpstream(data));
  registerPostOnly('/api/gateway/sessions', data => activeService.listSessions(data));
  registerPostOnly('/api/gateway/revoke', data => activeService.revokeSessions(data));
  registerPostOnly('/api/gateway/rotate-passcode', data => activeService.rotatePasscode(data));
  registerPostOnly('/api/gateway/kill-switch', data => activeService.triggerKillSwitch(data));
  registerPostOnly('/api/gateway/audit', data => activeService.recentAudit(data));
  registerPostOnly('/api/compatibility/check', data => activeService.checkCompatibility(data));
  registerPostOnly('/api/observability/oauth', data => activeService.oauthObservability(data));
  registerPostOnly('/api/gateway/workspace/switch', data => activeService.switchWorkspace(data));
  registerPostOnly('/api/gateway/workspace/upsert', data => activeService.upsertWorkspace(data));
  registerPostOnly('/api/gateway/workspace/remove', data => activeService.removeWorkspace(data));
  registerPostOnly('/api/gateway/autostart', data => activeService.autostart(data));
  registerPostOnly('/api/gateway/agent-settings', data => activeService.updateAgentSettings(data));
  registerPostOnly('/api/gateway/notifier/update', data => activeService.updateNotifier(data));
  registerPostOnly('/api/gateway/notifier/test', data => activeService.testNotifier(data));
  registerPostOnly('/api/fs/pick-folder', data => activeService.pickFolder(data));
  registerPostOnly('/api/adapters/list', () => activeService.listAdapters());
  registerPostOnly('/api/tunnel/start', data => activeService.startTunnel(data));
  registerPostOnly('/api/tunnel/stop', data => activeService.stopTunnel(data));
  registerPostOnly('/api/tunnel/verify', data => activeService.verifyTunnel(data));
  registerPostOnly('/api/tools/detect', () => activeService.detectTools());
  registerPostOnly('/api/gemini/ask', data => activeService.askGemini(data));
  registerPostOnly('/api/devmode/connect', data => activeService.connectDevMode(data));
  registerPostOnly('/api/clipboard/copy', data => activeService.clipboardCopy(data));

  await app.run();
  return { app, service: activeService };
}

const isMain = Boolean(process.argv[1]) && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  installEpipeGuard();
  const started = await startServer();
  if (started) {
    const { app, service } = started;
    const stopWatching = startSelfReloadWatcher(dirname(fileURLToPath(import.meta.url)), async () => {
      service.shutdown();
      try { await app.close(); } catch {}
      process.exit(0);
    });
    const shutdown = async () => {
      stopWatching();
      service.shutdown();
      try { await app.close(); } catch {}
      process.exit(0);
    };
    for (const sig of ['SIGTERM', 'SIGINT']) {
      process.once(sig, () => { void shutdown(); });
    }
  }
}

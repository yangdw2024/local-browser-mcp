window.__ModuleLoader__.load({
  id: 'local-browser-mcp',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback } = React;

    const NS = 'localBrowser';
    const STYLE_ID = 'local-browser-mcp-dsh-styles';

    const en = {
      nav: 'Local browser',
      title: 'Local browser bridge',
      subtitle: 'Auto-discover Chrome, Edge, and Brave on this machine and choose which browser and profile your AI agents connect to.',
      refresh: 'Refresh',
      refreshing: 'Scanning…',
      autoTitle: 'Automatic (Recommended)',
      autoDesc: 'Connects to whichever local browser currently has remote debugging active, or launches your first installed browser.',
      selected: 'Selected',
      select: 'Use this browser',
      liveDirect: 'Direct link active',
      liveManaged: 'Dedicated window running',
      liveResearch: 'Research profile active',
      notDebugging: 'Debugging off',
      launchBtn: 'Launch research window',
      launching: 'Launching…',
      copyInspect: 'Copy debug URL',
      copied: 'Copied!',
      profilesTitle: 'Detected accounts / profiles',
      noProfiles: 'No saved profiles detected yet',
      downloadDirLabel: 'Default download directory',
      downloadDirHint: 'Optional folder path where browser_download saves PDFs / SI files when save_path is omitted.',
      saveDir: 'Save',
      savedMsg: 'Saved! Next tool call will automatically switch to this browser.',
      directTip: 'Tip: To connect directly to your everyday browser window (keeping all logins & institutional/campus access), open {url} and check "Allow remote debugging".',
      securityTitle: 'Security & Isolation (Least-Privilege)',
      securityDesc: 'High-risk sites (banking, password managers, webmail, cloud consoles, OAuth/settings) are blocked by default. Use Research Profile for cookie isolation.',
      modeLabel: 'Domain policy',
      modeStandard: 'Standard (High-risk denylist)',
      modeStrict: 'Research Strict (Academic allowlist only)',
      writeLabel: 'Write operations',
      writeCrossOrigin: 'Confirm cross-origin writes (Default)',
      writeReadOnly: 'Read-only (Block click/type/download/eval)',
      writeAllowlisted: 'Allow academic allowlist',
      evalToggle: 'Allow browser_evaluate (arbitrary JS)',
      evalOff: 'Disabled (Recommended)',
      evalOn: 'Enabled',
      loadError: 'Could not reach host bridge: ',
    };

    const zh = {
      nav: '本地浏览器',
      title: '本地真实浏览器连接',
      subtitle: '自动探索本机已安装的 Chrome、Edge、Brave 浏览器及账号，随时切换 AI 要连接的浏览器，立即生效无需重启。',
      refresh: '重新扫描',
      refreshing: '扫描中…',
      autoTitle: '自动选择（推荐）',
      autoDesc: '自动连接当前已开启远程调试的浏览器；若都未开启，则自动拉起隔离的科研专属浏览器。',
      selected: '当前选用',
      select: '切换为此浏览器',
      liveDirect: '日常窗口已直连',
      liveManaged: '专属窗口运行中',
      liveResearch: '科研隔离窗口运行中',
      notDebugging: '未开启调试',
      launchBtn: '启动科研隔离窗口',
      launching: '启动中…',
      copyInspect: '复制调试页地址',
      copied: '已复制',
      profilesTitle: '识别到的账号 / 配置文件',
      noProfiles: '暂未检测到已保存的账号配置',
      downloadDirLabel: '默认文献 / 文件下载目录',
      downloadDirHint: '留空则默认保存到当前会话工作区；填写目录路径后，browser_download 会默认落盘到此处。',
      saveDir: '保存目录',
      savedMsg: '已保存！下一次调用浏览器工具将自动切换，无需重启 DSH。',
      directTip: '直连日常窗口提示：在浏览器地址栏打开 {url} 并勾选「允许远程调试」，即可不关窗口直接复用你所有的机构权限与 Cookie。',
      securityTitle: '最小权限安全与隔离策略',
      securityDesc: '默认拦截网银支付、密码管理器、邮箱、云控制台与 OAuth 授权页；推荐使用「科研隔离窗口」实现与日常 Cookie 的物理隔离。',
      modeLabel: '域名策略',
      modeStandard: '标准模式（默认拦截高危敏感域）',
      modeStrict: '科研严格模式（仅放行学术白名单域）',
      writeLabel: '写操作护栏',
      writeCrossOrigin: '跨域写操作需确认（默认）',
      writeReadOnly: '只读模式（禁止点击/填表/下载/JS）',
      writeAllowlisted: '仅放行白名单写操作',
      evalToggle: '允许 browser_evaluate（执行任意 JS）',
      evalOff: '已禁用（推荐）',
      evalOn: '已开启',
      loadError: '无法读取宿主浏览器状态：',
    };

    const CSS = `
.lbm-wrap {
  max-width: 760px;
  color: var(--dsw-alias-label-primary, #1f2937);
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-size: 13px;
  line-height: 1.5;
}
.lbm-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.lbm-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, inherit);
}
.lbm-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--dsw-alias-label-tertiary, #6b7280);
}
.lbm-btn {
  appearance: none;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25));
  background: var(--dsw-alias-bg-secondary, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  border-radius: var(--dsw-radius-md, 8px);
  padding: 6px 12px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.lbm-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.1));
}
.lbm-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.lbm-btn-primary {
  background: var(--dsw-alias-state-business-primary, #2563eb);
  border-color: transparent;
  color: #ffffff;
}
.lbm-btn-primary:hover:not(:disabled) {
  opacity: 0.92;
  background: var(--dsw-alias-state-business-primary, #2563eb);
}
.lbm-card {
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.22));
  background: var(--dsw-alias-bg-secondary, rgba(128,128,128,0.04));
  border-radius: var(--dsw-radius-md, 10px);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lbm-card.lbm-active {
  border-color: var(--dsw-alias-state-business-primary, #2563eb);
  box-shadow: 0 0 0 1px var(--dsw-alias-state-business-primary, #2563eb);
}
.lbm-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.lbm-card-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.lbm-card-name {
  font-weight: 600;
  font-size: 14px;
}
.lbm-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25));
  color: var(--dsw-alias-label-secondary, #4b5563);
}
.lbm-badge-ok {
  color: #10b981;
  border-color: rgba(16, 185, 129, 0.35);
  background: rgba(16, 185, 129, 0.08);
}
.lbm-badge-selected {
  color: var(--dsw-alias-state-business-primary, #2563eb);
  border-color: rgba(37, 99, 235, 0.35);
  background: rgba(37, 99, 235, 0.08);
}
.lbm-meta {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, #6b7280);
  word-break: break-all;
}
.lbm-profiles {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.lbm-chip {
  appearance: none;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.22));
  background: var(--dsw-alias-bg-tertiary, rgba(128,128,128,0.06));
  color: var(--dsw-alias-label-primary, inherit);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 11.5px;
  cursor: pointer;
}
.lbm-chip:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.14));
}
.lbm-chip-active {
  border-color: var(--dsw-alias-state-business-primary, #2563eb);
  color: var(--dsw-alias-state-business-primary, #2563eb);
  font-weight: 600;
}
.lbm-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.lbm-input-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.lbm-input {
  flex: 1;
  min-width: 0;
  padding: 6px 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.28));
  background: var(--dsw-alias-bg-tertiary, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12.5px;
}
.lbm-notice {
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid rgba(16, 185, 129, 0.35);
  background: rgba(16, 185, 129, 0.08);
  font-size: 12.5px;
}
.lbm-error {
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid rgba(239, 68, 68, 0.35);
  background: rgba(239, 68, 68, 0.08);
  color: #ef4444;
  font-size: 12.5px;
}
`;

    function LocalBrowserIcon(props) {
      const size = (props && props.size) || 16;
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M3.6 9h16.8M3.6 15h16.8' }),
        h('path', { d: 'M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18' })
      );
    }

    function createTranslator(ctx, propT) {
      const bound = ctx.locale && typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : null;
      return (key) => {
        try {
          if (typeof propT === 'function') {
            const pVal = propT(NS + '.' + key);
            if (pVal && pVal !== key && pVal !== NS + '.' + key) return pVal;
          }
          if (bound) {
            const val = bound(key);
            if (val && val !== key && val !== NS + '.' + key) return val;
          }
        } catch (_) {}
        const snap = ctx.locale && typeof ctx.locale.getSnapshot === 'function' ? ctx.locale.getSnapshot() : null;
        const lang = ((snap && snap.active) || (typeof navigator !== 'undefined' && navigator.language) || '').toLowerCase();
        const dict = lang.startsWith('zh') ? zh : en;
        return dict[key] || en[key] || key;
      };
    }

    function makeSettingsComponent(ctx) {
      return function LocalBrowserSettingsPage(props) {
        const [, setLocaleTick] = useState(0);
        useEffect(() => {
          if (ctx.locale && typeof ctx.locale.subscribe === 'function') {
            return ctx.locale.subscribe(() => setLocaleTick((v) => v + 1));
          }
          return undefined;
        }, []);
        const t = createTranslator(ctx, props && props.t);
        const [report, setReport] = useState(null);
        const [loading, setLoading] = useState(true);
        const [busyKey, setBusyKey] = useState(null);
        const [downloadDir, setDownloadDir] = useState('');
        const [notice, setNotice] = useState('');
        const [error, setError] = useState('');
        const [copiedUrl, setCopiedUrl] = useState('');

        const fetchStatus = useCallback(async () => {
          setLoading(true);
          setError('');
          try {
            const res = await fetch('api/local-browser-mcp/status', { cache: 'no-store' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
            setReport(data);
            setDownloadDir((data.preferences && data.preferences.downloadDir) || '');
          } catch (err) {
            setError(t('loadError') + (err && err.message ? err.message : String(err)));
          } finally {
            setLoading(false);
          }
        }, []);

        useEffect(() => {
          fetchStatus();
        }, [fetchStatus]);

        const selectPreference = async (patch, key) => {
          setBusyKey(key);
          setError('');
          setNotice('');
          try {
            const res = await fetch('api/local-browser-mcp/select', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(patch),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
            if (data.report) setReport(data.report);
            setNotice(t('savedMsg'));
          } catch (err) {
            setError(err && err.message ? err.message : String(err));
          } finally {
            setBusyKey(null);
          }
        };

        const launchBrowser = async (channel, profileDirectory) => {
          setBusyKey('launch-' + channel);
          setError('');
          setNotice('');
          try {
            const res = await fetch('api/local-browser-mcp/launch', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ channel, profileDirectory }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
            if (data.report) setReport(data.report);
            setNotice((data.launched && data.launched.version && data.launched.version.Browser) || 'Ready');
          } catch (err) {
            setError(err && err.message ? err.message : String(err));
          } finally {
            setBusyKey(null);
          }
        };

        const copyInspect = async (url) => {
          try {
            await navigator.clipboard.writeText(url);
            setCopiedUrl(url);
            setTimeout(() => setCopiedUrl(''), 1800);
          } catch (_) {
            setNotice(url);
          }
        };

        const prefs = (report && report.preferences) || { preferredChannel: 'auto' };
        const sec = (prefs && prefs.security) || { mode: 'standard', writePolicy: 'confirm-cross-origin', allowEvaluate: false };
        const browsers = (report && report.browsers) || [];
        const compact = Boolean(props && props.compact);

        return h(
          'div',
          { className: 'lbm-wrap' },
          !compact &&
            h(
              'div',
              { className: 'lbm-header' },
              h(
                'div',
                null,
                h('h2', { className: 'lbm-title' }, t('title')),
                h('p', { className: 'lbm-sub' }, t('subtitle'))
              ),
              h(
                'button',
                { className: 'lbm-btn', onClick: fetchStatus, disabled: loading },
                loading ? t('refreshing') : t('refresh')
              )
            ),
          compact &&
            h(
              'div',
              { className: 'lbm-header' },
              h('p', { className: 'lbm-sub', style: { margin: 0 } }, t('subtitle')),
              h(
                'button',
                { className: 'lbm-btn', onClick: fetchStatus, disabled: loading },
                loading ? t('refreshing') : t('refresh')
              )
            ),
          error && h('div', { className: 'lbm-error' }, error),
          notice && h('div', { className: 'lbm-notice' }, notice),

          // Auto option card
          h(
            'div',
            { className: 'lbm-card ' + (prefs.preferredChannel === 'auto' ? 'lbm-active' : '') },
            h(
              'div',
              { className: 'lbm-card-top' },
              h(
                'div',
                { className: 'lbm-card-title-row' },
                h('span', { className: 'lbm-card-name' }, t('autoTitle')),
                prefs.preferredChannel === 'auto' &&
                  h('span', { className: 'lbm-badge lbm-badge-selected' }, t('selected'))
              ),
              h(
                'button',
                {
                  className: 'lbm-btn ' + (prefs.preferredChannel === 'auto' ? '' : 'lbm-btn-primary'),
                  disabled: prefs.preferredChannel === 'auto' || busyKey !== null,
                  onClick: () => selectPreference({ preferredChannel: 'auto', preferredProfile: '' }, 'auto'),
                },
                prefs.preferredChannel === 'auto' ? t('selected') : t('select')
              )
            ),
            h('div', { className: 'lbm-meta' }, t('autoDesc'))
          ),

          // Auto-discovered browser cards
          browsers.map((b) => {
            const isSelected = prefs.preferredChannel === b.channel;
            const liveResearch = Boolean(b.researchActivePort && b.researchActivePort.live);
            const liveDirect = Boolean(b.defaultActivePort && b.defaultActivePort.live);
            const liveManaged = Boolean(b.managedActivePort && b.managedActivePort.live);
            return h(
              'div',
              {
                key: b.channel,
                className: 'lbm-card ' + (isSelected ? 'lbm-active' : ''),
              },
              h(
                'div',
                { className: 'lbm-card-top' },
                h(
                  'div',
                  { className: 'lbm-card-title-row' },
                  h('span', { className: 'lbm-card-name' }, b.name),
                  liveResearch
                    ? h('span', { className: 'lbm-badge lbm-badge-ok' }, t('liveResearch'))
                    : liveDirect
                      ? h('span', { className: 'lbm-badge lbm-badge-ok' }, t('liveDirect'))
                      : liveManaged
                        ? h('span', { className: 'lbm-badge lbm-badge-ok' }, t('liveManaged'))
                        : h('span', { className: 'lbm-badge' }, t('notDebugging')),
                  isSelected && h('span', { className: 'lbm-badge lbm-badge-selected' }, t('selected'))
                ),
                h(
                  'div',
                  { className: 'lbm-actions' },
                  h(
                    'button',
                    {
                      className: 'lbm-btn ' + (isSelected ? '' : 'lbm-btn-primary'),
                      disabled: isSelected || busyKey !== null,
                      onClick: () => selectPreference({ preferredChannel: b.channel }, 'sel-' + b.channel),
                    },
                    isSelected ? t('selected') : t('select')
                  ),
                  h(
                    'button',
                    {
                      className: 'lbm-btn',
                      disabled: busyKey !== null,
                      onClick: () => launchBrowser(b.channel, isSelected ? prefs.preferredProfile : undefined),
                    },
                    busyKey === 'launch-' + b.channel ? t('launching') : t('launchBtn')
                  ),
                  h(
                    'button',
                    {
                      className: 'lbm-btn',
                      onClick: () => copyInspect(b.inspectUrl),
                    },
                    copiedUrl === b.inspectUrl ? t('copied') : t('copyInspect')
                  )
                )
              ),
              h('div', { className: 'lbm-meta' }, b.executablePath),
              h(
                'div',
                { className: 'lbm-meta' },
                t('directTip').replace('{url}', b.inspectUrl)
              ),
              b.profiles && b.profiles.length > 0
                ? h(
                    'div',
                    null,
                    h('div', { className: 'lbm-meta', style: { marginBottom: '6px' } }, t('profilesTitle')),
                    h(
                      'div',
                      { className: 'lbm-profiles' },
                      b.profiles.map((p) => {
                        const profActive = isSelected && prefs.preferredProfile === p.profileDirectory;
                        const label = p.email ? p.name + ' (' + p.email + ')' : p.name;
                        return h(
                          'button',
                          {
                            key: b.channel + ':' + p.profileDirectory,
                            className: 'lbm-chip ' + (profActive ? 'lbm-chip-active' : ''),
                            disabled: busyKey !== null,
                            onClick: () =>
                              selectPreference(
                                { preferredChannel: b.channel, preferredProfile: p.profileDirectory },
                                'prof-' + p.profileDirectory
                              ),
                          },
                          label
                        );
                      })
                    )
                  )
                : h('div', { className: 'lbm-meta' }, t('noProfiles'))
            );
          }),

          // Least-privilege security card
          h(
            'div',
            { className: 'lbm-card' },
            h('div', { className: 'lbm-card-name' }, t('securityTitle')),
            h('div', { className: 'lbm-meta' }, t('securityDesc')),
            h(
              'div',
              { className: 'lbm-actions' },
              h('span', { className: 'lbm-meta' }, t('modeLabel') + ': '),
              h(
                'button',
                {
                  className: 'lbm-chip ' + (sec.mode === 'standard' ? 'lbm-chip-active' : ''),
                  disabled: busyKey !== null,
                  onClick: () => selectPreference({ security: { mode: 'standard' } }, 'sec-std'),
                },
                t('modeStandard')
              ),
              h(
                'button',
                {
                  className: 'lbm-chip ' + (sec.mode === 'research-strict' ? 'lbm-chip-active' : ''),
                  disabled: busyKey !== null,
                  onClick: () => selectPreference({ security: { mode: 'research-strict' } }, 'sec-strict'),
                },
                t('modeStrict')
              )
            ),
            h(
              'div',
              { className: 'lbm-actions' },
              h('span', { className: 'lbm-meta' }, t('writeLabel') + ': '),
              h(
                'button',
                {
                  className: 'lbm-chip ' + (sec.writePolicy === 'confirm-cross-origin' ? 'lbm-chip-active' : ''),
                  disabled: busyKey !== null,
                  onClick: () => selectPreference({ security: { writePolicy: 'confirm-cross-origin' } }, 'wp-cco'),
                },
                t('writeCrossOrigin')
              ),
              h(
                'button',
                {
                  className: 'lbm-chip ' + (sec.writePolicy === 'read-only' ? 'lbm-chip-active' : ''),
                  disabled: busyKey !== null,
                  onClick: () => selectPreference({ security: { writePolicy: 'read-only' } }, 'wp-ro'),
                },
                t('writeReadOnly')
              ),
              h(
                'button',
                {
                  className: 'lbm-chip ' + (sec.writePolicy === 'allow-allowlisted' ? 'lbm-chip-active' : ''),
                  disabled: busyKey !== null,
                  onClick: () => selectPreference({ security: { writePolicy: 'allow-allowlisted' } }, 'wp-al'),
                },
                t('writeAllowlisted')
              )
            ),
            h(
              'div',
              { className: 'lbm-actions' },
              h('span', { className: 'lbm-meta' }, t('evalToggle') + ': '),
              h(
                'button',
                {
                  className: 'lbm-chip ' + (!sec.allowEvaluate ? 'lbm-chip-active' : ''),
                  disabled: busyKey !== null,
                  onClick: () => selectPreference({ security: { allowEvaluate: false } }, 'eval-off'),
                },
                t('evalOff')
              ),
              h(
                'button',
                {
                  className: 'lbm-chip ' + (sec.allowEvaluate ? 'lbm-chip-active' : ''),
                  disabled: busyKey !== null,
                  onClick: () => selectPreference({ security: { allowEvaluate: true } }, 'eval-on'),
                },
                t('evalOn')
              )
            )
          ),

          // Default download directory card
          h(
            'div',
            { className: 'lbm-card' },
            h('div', { className: 'lbm-card-name' }, t('downloadDirLabel')),
            h('div', { className: 'lbm-meta' }, t('downloadDirHint')),
            h(
              'div',
              { className: 'lbm-input-row' },
              h('input', {
                className: 'lbm-input',
                value: downloadDir,
                placeholder: 'e.g. D:\\Papers\\Downloads',
                onChange: (e) => setDownloadDir(e.target.value),
              }),
              h(
                'button',
                {
                  className: 'lbm-btn',
                  disabled: busyKey !== null,
                  onClick: () => selectPreference({ downloadDir }, 'save-dir'),
                },
                t('saveDir')
              )
            )
          )
        );
      };
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        if (ctx.locale && typeof ctx.locale.register === 'function') {
          ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'local-browser-mcp: locales');
        }

        ctx.effect(() => {
          if (typeof document === 'undefined') return undefined;
          let el = document.getElementById(STYLE_ID);
          if (!el) {
            el = document.createElement('style');
            el.id = STYLE_ID;
            el.textContent = CSS;
            document.head.appendChild(el);
          }
          return () => {
            const existing = document.getElementById(STYLE_ID);
            if (existing) existing.remove();
          };
        }, 'local-browser-mcp: styles');

        const PageComponent = makeSettingsComponent(ctx);
        const t = createTranslator(ctx);

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'local-browser',
              order: 45,
              label: () => t('nav'),
              locale: NS,
            },
            PageComponent
          )
        );

        ctx.slots.inject('settings.section.icon', () =>
          ctx.slots.register(
            {
              name: 'settings.section.icon',
              id: 'local-browser',
            },
            LocalBrowserIcon
          )
        );

        ctx.slots.inject('plugins.bundle.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.bundle.config',
              key: 'local-browser-mcp',
              locale: NS,
            },
            (ownerProps = {}) =>
              ownerProps.view === 'summary' ? null : h(PageComponent, { compact: true })
          )
        );
      },
    };
  },
});

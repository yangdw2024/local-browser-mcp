export type BrowserChannel = "chrome" | "edge" | "brave" | "chromium";
export type BrowserPreferenceChannel = "auto" | BrowserChannel;
export type BrowserProfileMode = "research" | "managed" | "attach";

export type SecurityMode = "standard" | "research-strict" | "custom";
export type WritePolicy = "read-only" | "confirm-cross-origin" | "allow-allowlisted" | "unrestricted";
export type ToolPrivilegeTier = "read" | "navigate" | "write";

export interface SecurityPolicyConfig {
  mode: SecurityMode;
  writePolicy: WritePolicy;
  allowEvaluate: boolean;
  allowlist: string[];
  denylist: string[];
  disableDefaultDenylist?: boolean;
}

export interface DomainEvaluation {
  allowed: boolean;
  url: string;
  hostname: string;
  reason?: string;
  matchedRule?: string;
  tier: "default-deny" | "user-deny" | "allowlist" | "scheme-deny" | "metadata-deny" | "default-allow";
}

export interface SanitizedContentResult {
  wrappedText: string;
  sanitizedText: string;
  origin: string;
  injectionWarnings: string[];
  removedHiddenChars: number;
  truncated: boolean;
}

export interface CdpVersionInfo {
  Browser: string;
  "Protocol-Version": string;
  "User-Agent": string;
  "V8-Version"?: string;
  "WebKit-Version"?: string;
  webSocketDebuggerUrl: string;
}

export interface CdpTargetInfo {
  id: string;
  type: string;
  title: string;
  url: string;
  description?: string;
  webSocketDebuggerUrl?: string;
  devtoolsFrontendUrl?: string;
  faviconUrl?: string;
}

export interface BrowserDiscoveryResult {
  name: string;
  channel: BrowserChannel;
  executablePath: string;
  defaultUserDataDir: string;
}

export interface UserPreferences {
  preferredChannel: BrowserPreferenceChannel;
  profileMode?: BrowserProfileMode;
  preferredProfile?: string;
  cdpUrl?: string;
  downloadDir?: string;
  autoLaunch?: boolean;
  security?: SecurityPolicyConfig;
  updatedAt?: string;
}

export interface ExtractedLink {
  category: "pdf" | "si" | "dataset" | "doi" | "other";
  text: string;
  url: string;
  source: "anchor" | "meta";
}

export interface SnapshotNode {
  ref: number;
  tag: string;
  id?: string;
  classes?: string;
  role?: string;
  name?: string;
  text?: string;
  href?: string;
  type?: string;
  value?: string;
  placeholder?: string;
  box: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  depth: number;
  interactive: boolean;
}

export interface SnapshotResult {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  scroll: { x: number; y: number; scrollWidth: number; scrollHeight: number };
  truncated: boolean;
  totalNodes: number;
  nodes: SnapshotNode[];
}

export interface DownloadResult {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  filename: string;
  savedPath: string;
  sizeBytes: number;
  method: "browser-fetch" | "cdp-download";
}

export interface ConsoleEntry {
  level: string;
  text: string;
  timestamp: number;
  url?: string;
}

export interface NetworkEntry {
  requestId: string;
  url: string;
  method: string;
  status?: number;
  mimeType?: string;
  failureText?: string;
  timestamp: number;
}

export type HttpAuthMode = "none" | "bearer" | "oauth" | "cloudflare-access";

export interface HttpAuthConfig {
  mode: HttpAuthMode;
  /** Public HTTPS origin (e.g. https://browser-mcp.example.com) used for OAuth issuer & resource metadata */
  publicUrl?: string;
  /** Static Bearer token when mode === "bearer" */
  bearerToken?: string;
  /** Local browser-consent passcode when mode === "oauth" (auto-generated or loaded from secret store if omitted) */
  oauthPasscode?: string;
  /** Optional pre-registered manual OAuth client_id (for Gemini manual OAuth settings) */
  oauthClientId?: string;
  /** Optional pre-registered manual OAuth client_secret */
  oauthClientSecret?: string;
  /** File path to persist OAuth 2.1 clients/tokens across restarts (default: ~/.local-browser-mcp/oauth-state.json; set "memory" to disable) */
  oauthStatePath?: string;
  /** File path to persist local consent passcode across restarts (default: ~/.local-browser-mcp/gateway-secret.json; set "memory" to disable) */
  oauthSecretPath?: string;
  /** OAuth 2.1 access token TTL in seconds (default: 43200 = 12h; range: 300..86400) */
  accessTokenTtlSec?: number;
  /** OAuth 2.1 sliding refresh token TTL in seconds (default: 7776000 = 90d; range: 3600..31536000) */
  refreshTokenTtlSec?: number;
  /** Grace window in seconds for idempotent replay of an immediately-rotated refresh_token (default: 120) */
  refreshGraceSec?: number;
  /** Max consecutive failed consent passcode attempts before temporary lockout (default: 5) */
  maxConsentFailures?: number;
  /** Lockout duration in seconds after exceeding maxConsentFailures (default: 900 = 15m) */
  lockoutWindowSec?: number;
  /** Additional trusted OAuth redirect URI prefixes beyond Google Gemini & localhost */
  allowedRedirectPrefixes?: string[];
  /** Cloudflare Access Application Audience (AUD) tag when mode === "cloudflare-access" */
  cfAccessAud?: string;
  /** Cloudflare Zero Trust team domain (e.g. myteam.cloudflareaccess.com) */
  cfTeamDomain?: string;
  /** Optional custom JWKS JSON or verifier override (for testing / offline verification) */
  cfVerifySignature?: boolean;
}

export interface GatewayUpstreamConfig {
  /** URL route slug, exposed as /<route>/mcp (e.g. "desktop" -> /desktop/mcp) */
  route: string;
  /** Human-readable display name */
  name?: string;
  /** Executable command for stdio MCP server */
  command: string;
  /** Arguments passed to the stdio MCP server */
  args?: string[];
  /** Optional working directory */
  cwd?: string;
  /** Optional extra environment variables */
  env?: Record<string, string>;
  /** Optional server instructions override */
  instructions?: string;
  /** Enable or disable this upstream without deleting config */
  enabled?: boolean;
  /** Optional initial runtime enabled state (allows mounting a route disabled until toggled on via admin API) */
  defaultEnabled?: boolean;
  /** Optional timed lease duration in minutes when enabled on demand (e.g. 30 for /desktop/mcp) */
  leaseMinutes?: number;
  /** Per-request timeout in ms for upstream stdio MCP calls (default: 60000) */
  requestTimeoutMs?: number;
}

export interface GatewayToolProfileConfig {
  /** Profile id exposed as /<id>/mcp (must not collide with browser/agent/upstream route slugs) */
  id: string;
  /** Human-readable label shown in the control plane */
  label?: string;
  /** Disable a profile without deleting its config (default: true) */
  enabled?: boolean;
  /** Source MCP routes to aggregate tools from, e.g. ["/agent/mcp", "/browser/mcp"] (default: ["/agent/mcp"]) */
  sources?: string[];
  /** Optional tool name allow globs (supports "*"), e.g. ["local_*", "agent_*"] */
  includeTools?: string[];
  /** Optional tool name deny globs (supports "*"), applied after includeTools */
  excludeTools?: string[];
  /** Optional profile-level instructions returned to MCP clients */
  instructions?: string;
}

export type WorkspacePolicy = "read-only" | "code-edit" | "full-cli";
export type ToolAnnotationMode = "strict" | "trusted";
export type NotifierWebhookKind = "generic" | "feishu" | "dingtalk" | "wecom" | "telegram" | "serverchan";

export interface NotifierConfig {
  enabled?: boolean;
  webhookUrl?: string;
  webhookKind?: NotifierWebhookKind;
  telegramChatId?: string;
  desktopToast?: boolean;
}

export interface WorkspaceEntry {
  /** Short slug identifier (e.g. "calchem", "dsh-project", "calc-data") */
  id: string;
  /** Human-readable display label */
  label?: string;
  /** Absolute local directory path */
  path: string;
  /** Permission tier enforced on /agent/mcp operations in this workspace */
  policy: WorkspacePolicy;
}

export interface GatewayConfig {
  port: number;
  host: string;
  publicUrl?: string;
  auth: HttpAuthConfig;
  /** Mount built-in local-browser-mcp at /browser/mcp (default: true) */
  mountBrowser?: boolean;
  /** Opt-in: mount built-in sandboxed Local Workspace Executor & Async Agent Bridge at /agent/mcp */
  mountAgent?: boolean;
  /** Legacy single workspace root directory confined for /agent/mcp (auto-migrated to workspaces[] if workspaces is omitted) */
  agentWorkspace?: string;
  /** Named multi-workspace registry with per-workspace permission policies */
  workspaces?: WorkspaceEntry[];
  /** Active default workspace id from workspaces[] */
  activeWorkspaceId?: string;
  /** Max concurrent heavy background agent tasks (default: 2; extra tasks queue automatically) */
  maxConcurrentHeavy?: number;
  /** MCP ToolAnnotation mode: "strict" marks writes destructiveHint:true; "trusted" marks confined workspace writes non-destructive to stop repetitive Gemini Web confirmation popups */
  toolAnnotationMode?: ToolAnnotationMode;
  /** Async task completion notification settings (Webhook + optional desktop toast) */
  notifier?: NotifierConfig;
  /** Optional path to persist task queue history (default: ~/.local-browser-mcp/tasks.json; set "memory" to disable) */
  tasksStorePath?: string;
  /** Optional path to gateway.json so hot workspace edits persist back to disk */
  configPath?: string;
  /** Expose legacy /mcp root alias in /health routes list (default: false; /mcp still routes when mountBrowser is true) */
  legacyRootAlias?: boolean;
  /** Enable loopback-only /_admin/* control API and gateway.pid file (default: true) */
  adminControl?: boolean;
  /** Optional custom path for gateway.pid (set "none" to disable PID file in tests) */
  pidFilePath?: string;
  /** Optional custom path for structured audit.jsonl (set "memory" to disable disk audit in tests) */
  auditLogPath?: string;
  /** Extra stdio MCP servers routed by path /<route>/mcp */
  upstreams: GatewayUpstreamConfig[];
  /** Curated virtual MCP routes aggregating a filtered subset of tools from one or more source routes */
  toolProfiles?: GatewayToolProfileConfig[];
}

export interface ServerConfig {
  cdpUrl: string;
  cdpUrlExplicit?: boolean;
  port: number;
  host: string;
  downloadDir: string;
  autoLaunch: boolean;
  profileMode?: BrowserProfileMode;
  browserChannel?: BrowserChannel;
  browserChannelExplicit?: boolean;
  preferredChannelOverride?: BrowserPreferenceChannel;
  browserPath?: string;
  userDataDir?: string;
  profileDirectory?: string;
  profileDirectoryExplicit?: boolean;
  connectTimeoutMs: number;
  preferencesPath?: string;
  security?: Partial<SecurityPolicyConfig>;
  /** Run Streamable HTTP in stateless mode (recommended for Gemini Developer Mode & cloud tunnels) */
  stateless?: boolean;
  /** Remote HTTP mode flag: makes browser_wait_for_human return immediately instead of blocking */
  remoteHttp?: boolean;
  /** Authentication configuration for HTTP / Gateway endpoints */
  httpAuth?: HttpAuthConfig;
}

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
  /** Local browser-consent passcode when mode === "oauth" (auto-generated if omitted) */
  oauthPasscode?: string;
  /** Optional pre-registered manual OAuth client_id (for Gemini manual OAuth settings) */
  oauthClientId?: string;
  /** Optional pre-registered manual OAuth client_secret */
  oauthClientSecret?: string;
  /** File path to persist OAuth 2.1 clients/tokens across restarts (default: ~/.local-browser-mcp/oauth-state.json; set "memory" to disable) */
  oauthStatePath?: string;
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
}

export interface GatewayConfig {
  port: number;
  host: string;
  publicUrl?: string;
  auth: HttpAuthConfig;
  /** Mount built-in local-browser-mcp at /browser/mcp and /mcp (default: true) */
  mountBrowser?: boolean;
  /** Opt-in: mount built-in sandboxed Local Workspace Executor & Async Agent Bridge at /agent/mcp */
  mountAgent?: boolean;
  /** Workspace root directory confined for /agent/mcp (default: process.cwd()) */
  agentWorkspace?: string;
  /** Additional local stdio MCP servers routed by path /<route>/mcp */
  upstreams: GatewayUpstreamConfig[];
}

export interface ServerConfig {
  cdpUrl: string;
  port: number;
  host: string;
  downloadDir: string;
  autoLaunch: boolean;
  profileMode?: BrowserProfileMode;
  browserChannel?: BrowserChannel;
  browserChannelExplicit?: boolean;
  browserPath?: string;
  userDataDir?: string;
  profileDirectory?: string;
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

export type BrowserChannel = "chrome" | "edge" | "brave" | "chromium";
export type BrowserPreferenceChannel = "auto" | BrowserChannel;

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
  preferredProfile?: string;
  cdpUrl?: string;
  downloadDir?: string;
  autoLaunch?: boolean;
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

export interface ServerConfig {
  cdpUrl: string;
  port: number;
  host: string;
  downloadDir: string;
  autoLaunch: boolean;
  browserChannel?: BrowserChannel;
  browserChannelExplicit?: boolean;
  browserPath?: string;
  userDataDir?: string;
  profileDirectory?: string;
  connectTimeoutMs: number;
  preferencesPath?: string;
}

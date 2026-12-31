export {
  LocalBrowserManager,
  sanitizeFilename,
  sanitizeDownloadFilenameStrict,
  resolveDownloadTargetPath,
  assertHttpOrHttpsUrl,
  extractFilenameFromDisposition,
  inferFilenameFromUrl,
} from "./cdp-client.js";
export {
  discoverBrowsers,
  launchLocalBrowser,
  assertSafeProfileDirectory,
  probeCdpEndpoint,
  getManagedProfileDir,
  getResearchProfileDir,
  getProfileDirForMode,
  readDevToolsActivePort,
  discoverDevToolsActivePort,
  discoverBrowserProfiles,
  discoverBrowserEcosystem,
  resolveBrowserEndpoint,
  resolveBrowserEndpoints,
  buildRecoveryGuidance,
  inspectUrlForChannel,
  browserMatchesChannel,
} from "./browser-launcher.js";
export {
  createMcpServer,
  createDefaultConfig,
  resolveHttpAuthConfig,
  PACKAGE_VERSION,
  SERVER_INSTRUCTIONS,
} from "./mcp-server.js";
export { runStdioServer, runHttpServer, startHttpServer } from "./transports.js";
export {
  HttpAuthController,
  DEFAULT_ALLOWED_REDIRECT_PREFIXES,
  OAUTH_CLIENT_REDIRECT_PRESETS,
  resolveAllowedRedirectPrefixes,
  computePkceS256,
  isRedirectUriAllowed,
  isLoopbackAddress,
  isCimdClientId,
  isPrivateOrReservedIp,
  validateCimdUrl,
  fetchAndValidateCimdDocument,
  getDefaultOAuthStatePath,
  getDefaultOAuthSecretPath,
  loadPersistedPasscode,
  savePersistedPasscode,
  writeFileAtomicSync,
} from "./oauth.js";
export {
  startMcpGateway,
  getDefaultGatewayConfigPath,
  getDefaultGatewayPidPath,
  readGatewayPidRecord,
  initSampleGatewayConfig,
  loadGatewayConfig,
} from "./gateway.js";
export {
  AuditLedger,
  getDefaultAuditLogPath,
  extractRpcAuditMeta,
} from "./audit-log.js";
export {
  TaskStore,
  getDefaultTasksStorePath,
} from "./task-governor.js";
export {
  getAutostartStatus,
  installAutostart,
  uninstallAutostart,
} from "./autostart.js";
export {
  TaskNotifier,
  buildWebhookBody,
} from "./notifier.js";
export {
  CLIENT_DEFINITIONS,
  detectManagedClients,
  installForClient,
  uninstallForClient,
  mergeJsonMcpConfig,
  removeJsonMcpConfig,
  mergeTomlMcpConfig,
  removeTomlMcpConfig,
  buildServerArgs,
} from "./auto-installer.js";
export { startGuiWizard } from "./gui-wizard.js";
export {
  loadPreferences,
  savePreferences,
  getDefaultPreferencesPath,
  normalizeChannel,
  normalizeProfileMode,
} from "./preferences.js";
export {
  ACADEMIC_ALLOWLIST_PRESET,
  DEFAULT_DENY_PATTERNS,
  classifyToolPrivilege,
  getDefaultSecurityPolicy,
  evaluateUrlPolicy,
  evaluateWriteOperation,
  sanitizeUntrustedWebText,
  wrapUntrustedText,
  sanitizeSnapshotResult,
} from "./security.js";
export {
  mountDshRoutes,
  apply,
  isAllowedDshRequest,
  registerDshBrowserTools,
  zodInputMapToDshParameters,
} from "./dsh-host.js";
export {
  LocalAgentBridgeManager,
  createAgentBridgeMcpServer,
  detectLocalCliTools,
  resolveConfinedPath,
  isSensitiveFilename,
  buildAgentCommandSpec,
  escapeWindowsCmdArg,
  escapeWindowsCmdShimArg,
  selectPreferredWindowsBinary,
} from "./agent-bridge.js";
export { askGeminiWeb, cleanGeminiChrome } from "./recipes/gemini.js";
export { connectGeminiDevMode, resolveChromeDevToolsWsUrl } from "./recipes/gemini-devmode.js";
export {
  DSH_BUNDLED_SKILL_RANK,
  getBundledSkillsRoot,
  parseSkillMarkdown,
  listBundledSkills,
  readBundledSkill,
  resolveSkillTargetDirs,
  installBundledSkills,
  registerBundledSkillsWithDsh,
} from "./skill-installer.js";
export {
  getAdaptersDir,
  getBundledAdaptersDir,
  assertValidAdapterName,
  renderUrlTemplate,
  validateAdapterSpec,
  listAdapters,
  resolveAdapterFile,
  initAdapter,
  checkAdapter,
  runAdapter,
} from "./adapters.js";
export type * from "./adapters.js";
export type * from "./types.js";
export type * from "./auto-installer.js";
export type * from "./gui-wizard.js";
export type * from "./dsh-host.js";
export type * from "./agent-bridge.js";
export type * from "./recipes/gemini.js";
export type * from "./skill-installer.js";

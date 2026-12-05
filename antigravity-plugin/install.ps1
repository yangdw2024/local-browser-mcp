[CmdletBinding()]
param(
  [switch]$Uninstall,
  [string]$PluginDir = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir
$SourcePlugin = Join-Path $ScriptDir 'agy-local-browser'

if ([string]::IsNullOrWhiteSpace($PluginDir)) {
  $PluginDir = Join-Path (Join-Path (Join-Path (Join-Path $HOME '.gemini') 'config') 'plugins') 'agy-local-browser'
}

if ($Uninstall) {
  if (Test-Path -LiteralPath $PluginDir) {
    Remove-Item -LiteralPath $PluginDir -Recurse -Force
    Write-Host "[OK] Removed Antigravity plugin: $PluginDir"
  } else {
    Write-Host "[SKIP] Plugin not installed: $PluginDir"
  }
  exit 0
}

if (-not (Test-Path -LiteralPath (Join-Path $SourcePlugin 'plugin.json'))) {
  throw "Plugin source not found: $SourcePlugin"
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($null -eq $nodeCmd) {
  Write-Warning "Node.js (>=18.18) was not found on PATH. Antigravity Sidecar requires Node.js."
} else {
  $prevPref = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $nodeVer = (& $nodeCmd.Source --version 2>$null | Select-Object -First 1)
    if ($nodeVer) {
      Write-Host "[INFO] Detected Node.js: $nodeVer"
    }
  } finally {
    $ErrorActionPreference = $prevPref
  }
}

$parentDir = Split-Path -Parent $PluginDir
if (-not (Test-Path -LiteralPath $parentDir)) {
  New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
}
if (-not (Test-Path -LiteralPath $PluginDir)) {
  New-Item -ItemType Directory -Path $PluginDir -Force | Out-Null
}

# Copy contents in-place so live upgrades work on Windows even when the running
# sidecar process holds a CWD handle on sidecars/local_browser_hub (triggers self-reload).
Get-ChildItem -LiteralPath $SourcePlugin -Force | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination $PluginDir -Recurse -Force
}

$distCli = Join-Path (Join-Path $RepoRoot 'dist') 'cli.js'
if (Test-Path -LiteralPath $distCli) {
  $resolvedCli = (Resolve-Path -LiteralPath $distCli).Path
  $runtimeObj = @{ cliPath = $resolvedCli }
  $runtimeJson = $runtimeObj | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText((Join-Path $PluginDir 'runtime.json'), $runtimeJson + "`n", (New-Object System.Text.UTF8Encoding($false)))

  $nodePath = if ($nodeCmd) { $nodeCmd.Source } else { 'node' }
  $mcpObj = @{
    mcpServers = @{
      'local-browser' = @{
        command = $nodePath
        args = @($resolvedCli, 'serve', '--auto-launch')
      }
    }
  }
  $mcpJson = $mcpObj | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText((Join-Path $PluginDir 'mcp_config.json'), $mcpJson + "`n", (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "[INFO] Bound local runtime CLI: $resolvedCli"
}

Write-Host "[OK] Installed agy-local-browser -> $PluginDir"
Write-Host "[NEXT] Restart Antigravity (or reload plugins) and open the 'Local Browser' Aux Pane."

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
SRC_PLUGIN="${SCRIPT_DIR}/agy-local-browser"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/agy-local-browser"
UNINSTALL=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --plugin-dir)
      if [ "$#" -lt 2 ]; then
        echo "[ERROR] --plugin-dir requires a path" >&2
        exit 1
      fi
      PLUGIN_DIR="$2"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--plugin-dir <dir>] [--uninstall]"
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [ "$UNINSTALL" -eq 1 ]; then
  if [ -d "$PLUGIN_DIR" ]; then
    rm -rf "$PLUGIN_DIR"
    echo "[OK] Removed Antigravity plugin: $PLUGIN_DIR"
  else
    echo "[SKIP] Plugin not installed: $PLUGIN_DIR"
  fi
  exit 0
fi

if [ ! -f "${SRC_PLUGIN}/plugin.json" ]; then
  echo "[ERROR] Plugin source not found: ${SRC_PLUGIN}" >&2
  exit 1
fi

if command -v node >/dev/null 2>&1; then
  echo "[INFO] Detected Node.js: $(node --version)"
else
  echo "[WARN] Node.js (>=18.18) was not found on PATH. Antigravity Sidecar requires Node.js." >&2
fi

mkdir -p "$PLUGIN_DIR"
cp -R "${SRC_PLUGIN}/." "$PLUGIN_DIR/"

DIST_CLI="${REPO_ROOT}/dist/cli.js"
if [ -f "$DIST_CLI" ] && command -v node >/dev/null 2>&1; then
  NODE_BIN="$(command -v node)"
  node -e "
    const fs = require('fs');
    const path = require('path');
    const pluginDir = process.argv[1];
    const cliPath = process.argv[2];
    const nodeBin = process.argv[3];
    fs.writeFileSync(path.join(pluginDir, 'runtime.json'), JSON.stringify({ cliPath }, null, 2) + '\n', 'utf8');
    const mcp = {
      mcpServers: {
        'local-browser': {
          command: nodeBin,
          args: [cliPath, 'serve', '--auto-launch'],
        },
      },
    };
    fs.writeFileSync(path.join(pluginDir, 'mcp_config.json'), JSON.stringify(mcp, null, 2) + '\n', 'utf8');
  " "$PLUGIN_DIR" "$DIST_CLI" "$NODE_BIN"
  echo "[INFO] Bound local runtime CLI: ${DIST_CLI}"
fi

echo "[OK] Installed agy-local-browser -> ${PLUGIN_DIR}"
echo "[NEXT] Restart Antigravity (or reload plugins) and open the 'Local Browser' Aux Pane."

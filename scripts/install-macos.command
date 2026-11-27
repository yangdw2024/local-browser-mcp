#!/usr/bin/env bash
set -euo pipefail

echo "===================================================="
echo "  Local Browser MCP - One-Click Visual Setup Wizard"
echo "===================================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[Tip] Node.js is not installed on this Mac."
  echo "Opening https://nodejs.org/ — please install the LTS version and double-click this file again."
  open "https://nodejs.org/" || true
  read -r -p "Press Enter to exit..."
  exit 1
fi

echo "Starting visual setup wizard — your browser will open automatically..."
npx -y local-browser-mcp@latest ui

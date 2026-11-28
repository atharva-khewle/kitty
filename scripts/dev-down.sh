#!/usr/bin/env bash
# Stop the local Kitty stack that scripts/dev-up.sh started. Nothing is deleted: the Supabase database and its
# volumes are kept, and no repo files are touched.
#   scripts/dev-down.sh             # stop the validator (Docker container) and local Supabase
#   scripts/dev-down.sh --emulator  # also stop the Android emulator (adb emu kill)
#
# The validator keeps its ledger inside its container, so stopping it discards chain state. That is how localnet
# always works: the next dev-up starts a fresh ledger and re-runs the seed. The web dev server (port 3000) is not
# stopped here; close it in its own terminal.
set -euo pipefail
cd "$(dirname "$0")/.."

SUPABASE="supabase@3.4.0"   # same CLI version as dev-up.sh and web/scripts/demo-reset.ts
EMU=0
for arg in "$@"; do
  case "$arg" in
    --emulator) EMU=1 ;;
    -h|--help) awk 'NR>1 && /^set /{exit} NR>1{sub(/^# ?/,""); print}' "$0"; exit 0 ;;
    *) echo "usage: $0 [--emulator]" >&2; exit 2 ;;
  esac
done

echo "== Validator (Docker container kitty-localnet)"
if out="$(bash scripts/localnet.sh down 2>&1)"; then
  echo "  $out"
else
  echo "  could not stop it: $out"
fi

echo "== Local Supabase (database kept)"
if npx --yes "$SUPABASE" status >/dev/null 2>&1; then
  if npx --yes "$SUPABASE" stop >/dev/null 2>&1; then
    echo "  stopped (data kept)"
  else
    echo "  stop failed. Try: npx supabase@3.4.0 stop" >&2
  fi
else
  echo "  not running"
fi

if [ "$EMU" = 1 ]; then
  echo "== Android emulator"
  ADB="${ADB:-}"
  if [ -z "$ADB" ]; then
    if command -v adb >/dev/null 2>&1; then ADB=adb
    elif [ -x ".cache/android/sdk/platform-tools/adb.exe" ]; then ADB=".cache/android/sdk/platform-tools/adb.exe"
    elif [ -x ".cache/android/sdk/platform-tools/adb" ]; then ADB=".cache/android/sdk/platform-tools/adb"
    fi
  fi
  if [ -z "$ADB" ]; then
    echo "  adb not found: skipped (set ADB=/path/to/adb to use another one)"
  else
    serials="$("$ADB" devices 2>/dev/null | awk '$1 ~ /^emulator-/ && $2 == "device" {print $1}' || true)"
    if [ -z "$serials" ]; then
      echo "  no emulator running"
    else
      while read -r s; do
        if [ -n "$s" ]; then
          "$ADB" -s "$s" emu kill >/dev/null 2>&1 || true
          echo "  sent kill to $s"
        fi
      done <<< "$serials"
    fi
  fi
fi

echo ""
echo "Done. Kept: the Supabase database, keys/, web/.env.local and .cache/. Start again with: bash scripts/dev-up.sh"

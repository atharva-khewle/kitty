#!/usr/bin/env bash
# Point a USB-connected Android phone (or the emulator) at the services running on this PC.
# The Kitty app defaults to http://localhost:3000 (API) and http://localhost:8899 (RPC), so all it
# needs is `adb reverse`: "localhost" on the phone then means "this PC".
#
#   scripts/phone-setup.sh             # reverse 3000 (API), 8899 (RPC), 8900 (RPC websocket)
#   scripts/phone-setup.sh --supabase  # also 54321 (local Supabase) - ONLY for live Activity updates
#   ANDROID_SERIAL=<serial> scripts/phone-setup.sh   # pick one device when several are attached
#
# The phone never needs Supabase for uploads or receipts: photos are PUT to the API, which stores them
# in the private bucket, and receipt links come from the API too. 54321 only lets the Activity tab use
# Supabase realtime; without it the tab polls every 5 s.
set -euo pipefail
cd "$(dirname "$0")/.."

ADB="${ADB:-}"
if [ -z "$ADB" ]; then
  if command -v adb >/dev/null 2>&1; then ADB=adb
  elif [ -x ".cache/android/sdk/platform-tools/adb.exe" ]; then ADB=".cache/android/sdk/platform-tools/adb.exe"
  elif [ -x ".cache/android/sdk/platform-tools/adb" ]; then ADB=".cache/android/sdk/platform-tools/adb"
  elif [ -n "${ANDROID_HOME:-}" ] && [ -x "$ANDROID_HOME/platform-tools/adb" ]; then ADB="$ANDROID_HOME/platform-tools/adb"
  else echo "adb not found. Install Android platform-tools or set ADB=/path/to/adb." >&2; exit 1
  fi
fi

PORTS=(3000 8899 8900)
[ "${1:-}" = "--supabase" ] && PORTS+=(54321)

devices="$("$ADB" devices | tail -n +2 | awk '$2=="device"{print $1}')"
if [ -z "$devices" ]; then
  echo "No device found. Plug the phone in, enable USB debugging and accept the prompt, then run this again." >&2
  "$ADB" devices >&2
  exit 1
fi
if [ -z "${ANDROID_SERIAL:-}" ] && [ "$(echo "$devices" | wc -l)" -gt 1 ]; then
  echo "More than one device attached; set ANDROID_SERIAL to one of:" >&2
  echo "$devices" >&2
  exit 1
fi

for p in "${PORTS[@]}"; do
  MSYS_NO_PATHCONV=1 "$ADB" reverse "tcp:$p" "tcp:$p" >/dev/null
  echo "adb reverse tcp:$p -> PC tcp:$p"
done
echo
"$ADB" reverse --list
cat <<'TXT'

Phone ready. Steps:
  1. PC services up: validator on :8899 (scripts/localnet.sh), API on :3000 (cd web && npm run dev).
  2. Install an MWA wallet on the phone (Phantom / Solflare / Seed Vault), or for testing the
     Solana Mobile fake wallet:  npx solana-mobile@latest device install fakewallet
     The wallet sends transactions itself, so it also relies on the reverse of 8899 above.
  3. Install Kitty:  adb install -r -g dist/kitty-arm64-v8a.apk      (emulator: dist/kitty-x86_64.apk)
  4. Open Kitty -> Connect wallet -> approve -> sign-in. Join a club from its invite code, then use
     the Claim and Approvals tabs.
Re-run this script after unplugging/replugging the phone or restarting adb (reverse mappings are lost).
TXT

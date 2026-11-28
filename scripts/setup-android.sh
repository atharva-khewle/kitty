#!/usr/bin/env bash
# Install the Android build toolchain that scripts/build-apk.sh expects. Everything stays inside the repo,
# under .cache/android (git-ignored):
#   JDK 17 (portable Temurin)  .cache/android/jdk/<jdk-17.x.y+z>
#   Android SDK               .cache/android/sdk: cmdline-tools/latest, platform-tools, platforms;android-37.0,
#                             build-tools;37.0.0, ndk;27.1.12297006, cmake;3.31.6
#   --emulator also           emulator, system-images;android-35;google_apis;x86_64 and the AVD "kitty35"
#                             in .cache/android/avd (ANDROID_AVD_HOME)
#
#   scripts/setup-android.sh --check                      # report present/missing, download nothing
#   scripts/setup-android.sh                              # install what is missing; stops before sdkmanager
#   scripts/setup-android.sh --accept-licenses            # also accept the Android SDK licences, then install
#   scripts/setup-android.sh --accept-licenses --emulator
#
# Exit codes: 0 complete (--check: every required item present), 1 missing or a step failed,
#             2 SDK licences not accepted yet (sdkmanager did not run), or bad usage.
# Idempotent: every step checks first and prints "ok (already installed)".
#
# Windows: LongPathsEnabled must be 1, or the native CMake/ninja builds hit MAX_PATH (260 characters).
# Set it once from an admin shell, then reboot:
#   reg add "HKLM\SYSTEM\CurrentControlSet\Control\FileSystem" /v LongPathsEnabled /t REG_DWORD /d 1 /f
# Downloads come only from the official URLs below. Nothing is deployed.
set -euo pipefail
cd "$(dirname "$0")/.."

# Official sources. "latest" moves over time, so a fresh download may be a newer patch release.
# Adoptium API: newest Temurin 17 GA build, Windows x64, zip (unpacks to one folder, jdk-17.x.y+z).
JDK_URL="https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse"
# Google Android command-line tools for Windows (sdkmanager.bat, avdmanager.bat); unpacks to cmdline-tools/.
CMDLINE_TOOLS_URL="https://dl.google.com/android/repository/commandlinetools-win-13114758_latest.zip"

CACHE=".cache/android"
JDK_DIR="$CACHE/jdk"
SDK="$CACHE/sdk"
AVD_HOME="$CACHE/avd"
AVD_NAME="kitty35"
AVD_DEVICE="pixel_7"
AVD_IMAGE="system-images;android-35;google_apis;x86_64"
REQUIRED_PKGS=("platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "ndk;27.1.12297006" "cmake;3.31.6")
SDKMANAGER="$SDK/cmdline-tools/latest/bin/sdkmanager.bat"
AVDMANAGER="$SDK/cmdline-tools/latest/bin/avdmanager.bat"
ROOT_WIN="$(pwd -W 2>/dev/null || pwd)"   # Windows-style path for the Java tools
SDK_WIN="$ROOT_WIN/$SDK"

MODE=install; ACCEPT=0; EMU=0
for arg in "$@"; do
  case "$arg" in
    --check) MODE=check ;;
    --accept-licenses) ACCEPT=1 ;;
    --emulator) EMU=1 ;;
    -h|--help) awk 'NR>1 && /^set /{exit} NR>1{sub(/^# ?/,""); print}' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; echo "usage: $0 [--check] [--accept-licenses] [--emulator]" >&2; exit 2 ;;
  esac
done

ok()  { printf '  %-44s ok (already installed)\n' "$1"; }
row() { printf '  %-44s %s\n' "$1" "$2"; }

# A file that proves an SDK package is installed (empty for an unknown package).
marker() {
  case "$1" in
    "platform-tools")                              echo "$SDK/platform-tools/adb.exe" ;;
    "platforms;android-37.0")                      echo "$SDK/platforms/android-37.0/android.jar" ;;
    "build-tools;37.0.0")                          echo "$SDK/build-tools/37.0.0/aapt2.exe" ;;
    "ndk;27.1.12297006")                           echo "$SDK/ndk/27.1.12297006/source.properties" ;;
    "cmake;3.31.6")                                echo "$SDK/cmake/3.31.6/bin/cmake.exe" ;;
    "emulator")                                    echo "$SDK/emulator/emulator.exe" ;;
    "system-images;android-35;google_apis;x86_64") echo "$SDK/system-images/android-35/google_apis/x86_64/system.img" ;;
    *) echo "" ;;
  esac
}
pkg_installed() { local m; m="$(marker "$1")"; [ -n "$m" ] && [ -e "$m" ]; }

# First JDK folder under .cache/android/jdk that has bin/java.exe (prints it relative to the repo root).
jdk_home() {
  local d
  for d in "$JDK_DIR"/*/; do
    if [ -f "$d/bin/java.exe" ]; then echo "${d%/}"; return 0; fi
  done
  return 1
}
cmdline_present() { [ -f "$SDKMANAGER" ] && [ -f "$AVDMANAGER" ]; }
avd_present() { [ -f "$AVD_HOME/$AVD_NAME.ini" ] && [ -f "$AVD_HOME/$AVD_NAME.avd/config.ini" ]; }

long_paths_check() {
  local v
  v="$(MSYS_NO_PATHCONV=1 reg query 'HKLM\SYSTEM\CurrentControlSet\Control\FileSystem' /v LongPathsEnabled 2>/dev/null | tr -d '\r' || true)"
  if grep -Eq 'LongPathsEnabled[[:space:]]+REG_DWORD[[:space:]]+0x1[[:space:]]*$' <<< "$v"; then
    echo "  LongPathsEnabled = 1 (ok)"
  else
    echo "  WARNING: LongPathsEnabled is not 0x1. Native builds can fail with MAX_PATH errors."
    echo "           From an admin shell, then reboot:"
    echo '           reg add "HKLM\SYSTEM\CurrentControlSet\Control\FileSystem" /v LongPathsEnabled /t REG_DWORD /d 1 /f'
  fi
}

check_only() {
  local missing=0 p
  echo "Android toolchain under $CACHE (check only, nothing is downloaded)"
  if JDK_HOME="$(jdk_home)"; then row "JDK 17 ($(basename "$JDK_HOME"))" "present"
  else row "JDK 17" "MISSING"; missing=$((missing + 1)); fi
  if cmdline_present; then row "cmdline-tools (latest)" "present"
  else row "cmdline-tools (latest)" "MISSING"; missing=$((missing + 1)); fi
  for p in "${REQUIRED_PKGS[@]}"; do
    if pkg_installed "$p"; then row "$p" "present"
    else row "$p" "MISSING"; missing=$((missing + 1)); fi
  done
  for p in "emulator" "$AVD_IMAGE"; do
    if pkg_installed "$p"; then row "$p" "present"
    elif [ "$EMU" = 1 ]; then row "$p" "MISSING"; missing=$((missing + 1))
    else row "$p" "not installed (optional: --emulator)"; fi
  done
  if avd_present; then row "AVD $AVD_NAME" "present"
  elif [ "$EMU" = 1 ]; then row "AVD $AVD_NAME" "MISSING"; missing=$((missing + 1))
  else row "AVD $AVD_NAME" "not created (optional: --emulator)"; fi
  long_paths_check
  if [ "$missing" = 0 ]; then
    echo "Complete. Next: ABIS=arm64-v8a bash scripts/build-apk.sh"
    exit 0
  fi
  echo "$missing required item(s) missing. Install with: bash scripts/setup-android.sh --accept-licenses"
  exit 1
}

if [ "$MODE" = check ]; then check_only; fi

# ---- install mode -------------------------------------------------------------------------------
DL_TMP=""
UNPACKED=""
cleanup() { if [ -n "$DL_TMP" ]; then rm -rf "$DL_TMP"; fi; }
trap cleanup EXIT

unzip_to() { # <zip> <folder>
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$1" -d "$2"
  else
    powershell.exe -NoProfile -Command "Expand-Archive -LiteralPath '$(cygpath -w "$1")' -DestinationPath '$(cygpath -w "$2")' -Force"
  fi
}

# Downloads <url> into a fresh empty folder and unpacks it; the tree is left in $UNPACKED until finish_fetch.
fetch_zip() { # <url> <file name>
  DL_TMP="$(mktemp -d "$CACHE/dl.XXXXXX")"
  echo "  downloading $2 from $1"
  if ! curl -fL --retry 3 --connect-timeout 30 -o "$DL_TMP/$2" "$1"; then
    echo "  download failed: $1" >&2
    exit 1
  fi
  echo "  unpacking $2"
  mkdir -p "$DL_TMP/unpacked"
  unzip_to "$DL_TMP/$2" "$DL_TMP/unpacked"
  UNPACKED="$DL_TMP/unpacked"
}
finish_fetch() { rm -rf "$DL_TMP"; DL_TMP=""; }

install_jdk() {
  fetch_zip "$JDK_URL" "temurin-17.zip"
  # Without bin/java.exe a folder is only an incomplete extraction. build-apk.sh takes the first folder, so drop it.
  for d in "$JDK_DIR"/*/; do
    if [ -d "$d" ]; then echo "  removing incomplete $d"; rm -rf "$d"; fi
  done
  mkdir -p "$JDK_DIR"
  mv "$UNPACKED"/* "$JDK_DIR"/
  finish_fetch
}

install_cmdline_tools() {
  fetch_zip "$CMDLINE_TOOLS_URL" "commandlinetools-win.zip"
  mkdir -p "$SDK/cmdline-tools"
  rm -rf "$SDK/cmdline-tools/latest"   # only reached when sdkmanager.bat is missing, so this folder is incomplete
  mv "$UNPACKED/cmdline-tools" "$SDK/cmdline-tools/latest"
  finish_fetch
}

# The same environment build-apk.sh uses, so sdkmanager and avdmanager see the same JDK and paths.
use_jdk() { # <JDK folder, relative to the repo root>
  export JAVA_HOME="$ROOT_WIN/$1"
  export PATH="$JAVA_HOME/bin:$PATH"
  export ANDROID_HOME="$SDK_WIN" ANDROID_SDK_ROOT="$SDK_WIN"
  export ANDROID_AVD_HOME="$ROOT_WIN/$AVD_HOME"
  mkdir -p .cache/tmp
  export TMP="$ROOT_WIN/.cache/tmp" TEMP="$ROOT_WIN/.cache/tmp"
  export JAVA_TOOL_OPTIONS="-Djdk.net.unixdomain.tmpdir=$ROOT_WIN/.cache/tmp -Djava.io.tmpdir=$ROOT_WIN/.cache/tmp"
}

accept_licences() {
  local answers="$CACHE/licence-answers.txt" i
  for i in $(seq 1 60); do echo y; done > "$answers"
  echo "  accepting the Android SDK licences (you passed --accept-licenses)"
  if ! MSYS_NO_PATHCONV=1 "$SDKMANAGER" --sdk_root="$SDK_WIN" --licenses < "$answers" > "$CACHE/sdkmanager-licenses.log" 2>&1; then
    rm -f "$answers"
    echo "  licence step failed, see $CACHE/sdkmanager-licenses.log" >&2
    exit 1
  fi
  rm -f "$answers"
  echo "  licences accepted"
}

echo "Android toolchain under $CACHE"
mkdir -p "$CACHE"

if JDK_HOME="$(jdk_home)"; then
  ok "JDK 17 ($(basename "$JDK_HOME"))"
else
  echo "  JDK 17 (Temurin) is missing, installing it"
  install_jdk
  JDK_HOME="$(jdk_home)" || { echo "  JDK install failed: no bin/java.exe under $JDK_DIR" >&2; exit 1; }
  echo "  installed $(basename "$JDK_HOME")"
fi
use_jdk "$JDK_HOME"

if cmdline_present; then
  ok "cmdline-tools (latest)"
else
  echo "  cmdline-tools are missing, installing them"
  install_cmdline_tools
  cmdline_present || { echo "  cmdline-tools install failed: $SDKMANAGER not found" >&2; exit 1; }
  echo "  installed cmdline-tools (latest)"
fi

WANT=("${REQUIRED_PKGS[@]}")
if [ "$EMU" = 1 ]; then WANT+=("emulator" "$AVD_IMAGE"); fi
MISSING_PKGS=()
for p in "${WANT[@]}"; do
  if pkg_installed "$p"; then ok "$p"; else MISSING_PKGS+=("$p"); fi
done

if [ "${#MISSING_PKGS[@]}" -gt 0 ]; then
  if [ "$ACCEPT" != 1 ]; then
    echo ""
    echo "  Not installed yet: ${MISSING_PKGS[*]}"
    echo "  sdkmanager needs the Android SDK licences accepted (https://developer.android.com/studio/terms)."
    echo "  Stopped before sdkmanager, so nothing was installed. Either accept and install in one go:"
    if [ "$EMU" = 1 ]; then echo "    bash scripts/setup-android.sh --accept-licenses --emulator"
    else echo "    bash scripts/setup-android.sh --accept-licenses"; fi
    echo "  or accept the licences yourself, then run this script again:"
    echo "    $ROOT_WIN/$SDKMANAGER --sdk_root=$SDK_WIN --licenses"
    exit 2
  fi
  accept_licences
  echo "  installing: ${MISSING_PKGS[*]}"
  if ! MSYS_NO_PATHCONV=1 "$SDKMANAGER" --sdk_root="$SDK_WIN" "${MISSING_PKGS[@]}"; then
    echo "  sdkmanager failed. Run this script again: finished packages are skipped." >&2
    exit 1
  fi
  for p in "${MISSING_PKGS[@]}"; do
    if pkg_installed "$p"; then echo "  installed $p"
    else echo "  $p is still missing after sdkmanager" >&2; exit 1
    fi
  done
fi

if [ "$EMU" = 1 ]; then
  if avd_present; then
    ok "AVD $AVD_NAME"
  else
    echo "  creating AVD $AVD_NAME ($AVD_DEVICE, $AVD_IMAGE)"
    mkdir -p "$AVD_HOME"
    # "no" answers avdmanager's custom-hardware-profile question, so the stock pixel_7 profile is used.
    if ! MSYS_NO_PATHCONV=1 "$AVDMANAGER" create avd --name "$AVD_NAME" --package "$AVD_IMAGE" --device "$AVD_DEVICE" <<< "no"; then
      echo "  AVD creation failed" >&2
      exit 1
    fi
    avd_present || { echo "  AVD $AVD_NAME was not created" >&2; exit 1; }
    echo "  created AVD $AVD_NAME"
  fi
fi

echo ""
long_paths_check
echo "Toolchain ready."
echo "  Phone:    ABIS=arm64-v8a bash scripts/build-apk.sh"
echo "  Emulator: ABIS=x86_64 bash scripts/build-apk.sh"
if [ "$EMU" = 1 ]; then
  echo "  Start the emulator: ANDROID_AVD_HOME=$ROOT_WIN/$AVD_HOME $SDK_WIN/emulator/emulator.exe -avd $AVD_NAME"
fi

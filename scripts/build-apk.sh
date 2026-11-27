#!/usr/bin/env bash
# Build the Kitty Android APK locally (no EAS / no cloud). Toolchain lives in .cache/android:
# portable JDK 17 + Android SDK (platform 37.0, build-tools 37.0.0, NDK 27.1.12297006).
#   scripts/build-apk.sh            # release APK (debug-signed, sideloadable), arm64-v8a
#   ABIS=arm64-v8a,x86_64 scripts/build-apk.sh   # also for the x86_64 emulator
# Output: dist/kitty-<abis>.apk
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd -W 2>/dev/null || pwd)"
export JAVA_HOME="$ROOT/.cache/android/jdk/$(ls .cache/android/jdk | head -1)"
export ANDROID_HOME="$ROOT/.cache/android/sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export GRADLE_USER_HOME="$ROOT/.cache/gradle"
export PATH="$JAVA_HOME/bin:$PATH"
# JDK's Windows selector uses an AF_UNIX socket in %TEMP%; the default 8.3 temp path breaks it
# ("Unable to establish loopback connection"), so give the JVM a plain temp dir in the repo.
mkdir -p .cache/tmp
export TMP="$ROOT/.cache/tmp" TEMP="$ROOT/.cache/tmp"
export JAVA_TOOL_OPTIONS="-Djdk.net.unixdomain.tmpdir=$ROOT/.cache/tmp -Djava.io.tmpdir=$ROOT/.cache/tmp"
ABIS="${ABIS:-arm64-v8a}"

cd mobile
[ -d android ] || npx expo prebuild -p android --no-install
cd android
# Keep the machine responsive: few workers, modest heaps.
./gradlew assembleRelease --max-workers=3 \
  -PreactNativeArchitectures="$ABIS" \
  -Dorg.gradle.jvmargs="-Xmx2g -XX:MaxMetaspaceSize=768m" \
  -Pkotlin.daemon.jvmargs="-Xmx1g" \
  --no-daemon
cd ../..
mkdir -p dist
cp mobile/android/app/build/outputs/apk/release/app-release.apk "dist/kitty-${ABIS//,/-}.apk"
ls -la dist/

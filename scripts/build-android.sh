#!/usr/bin/env bash
# Build a release APK for personal use. Default: 64-bit ARM (phones and Apple Silicon emulators).
# Usage: scripts/build-android.sh [arm64-v8a|x86_64]
set -euo pipefail
cd "$(dirname "$0")/.."

arch="${1:-arm64-v8a}"

# The build needs JDK 17, which is not the default Java on the Mac.
if [[ "$(uname)" == Darwin ]]; then
  JAVA_HOME="$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home"
  export JAVA_HOME
fi

export NODE_ENV=production
export SENTRY_DISABLE_AUTO_UPLOAD=true

pnpm exec expo prebuild -p android --no-install

cd android
# R8 runs out of memory with the 2 GB heap that Expo sets.
./gradlew :app:assembleRelease \
  -PreactNativeArchitectures="$arch" \
  "-Dorg.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m" \
  --console=plain

echo "APK: $PWD/app/build/outputs/apk/release/app-release.apk"

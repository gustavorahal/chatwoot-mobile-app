#!/usr/bin/env bash
# Build a release APK for personal use. Default: 64-bit ARM (phones and Apple Silicon emulators).
# Usage: scripts/build-android.sh [arm64-v8a|x86_64] [extra Gradle arguments]
#
# Signs with release.p12 and release.pass from ~/.config/chatwoot-mobile (override: CHATWOOT_SIGNING_DIR).
# Android only accepts updates signed with the same key, so keep a backup of both files.
set -euo pipefail
cd "$(dirname "$0")/.."

arch="${1:-arm64-v8a}"

# The build needs JDK 17, which is not the default Java on the Mac.
if [[ "$(uname)" == Darwin ]]; then
  JAVA_HOME="$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home"
  export JAVA_HOME
fi

signing_dir="${CHATWOOT_SIGNING_DIR:-$HOME/.config/chatwoot-mobile}"
for file in release.p12 release.pass; do
  if [[ ! -f "$signing_dir/$file" ]]; then
    echo "Missing signing file: $signing_dir/$file" >&2
    exit 1
  fi
done

sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
apksigner="$sdk/build-tools/36.0.0/apksigner"
if [[ ! -x "$apksigner" ]]; then
  echo "Missing $apksigner (install build-tools;36.0.0)" >&2
  exit 1
fi

export NODE_ENV=production
export SENTRY_DISABLE_AUTO_UPLOAD=true

pnpm exec expo prebuild -p android --no-install

cd android
# R8 runs out of memory with the 2 GB heap that Expo sets.
./gradlew :app:assembleRelease \
  -PreactNativeArchitectures="$arch" \
  "-Dorg.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m" \
  --console=plain \
  "${@:2}"

# Gradle signs with the public debug key. Replace that signature with the personal one.
out="$PWD/app/build/outputs/apk/release"
signed="$out/my-chatwoot-$arch.apk"
rm -f "$signed"
"$apksigner" sign \
  --ks "$signing_dir/release.p12" \
  --ks-pass "file:$signing_dir/release.pass" \
  --out "$signed" \
  "$out/app-release.apk"
"$apksigner" verify --print-certs "$signed"

echo "APK: $signed"

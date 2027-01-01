#!/usr/bin/env bash
# Builds the test variant of the app: its own package name, and trust only in the fake server.
set -euo pipefail
. "$(dirname "$0")/env.sh"

mkdir -p "$cache/res/raw"
if [[ ! -f "$cache/server.key" ]]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=localhost" \
    -addext "subjectAltName=DNS:localhost" \
    -keyout "$cache/server.key" -out "$cache/res/raw/e2e_server.pem" 2>/dev/null
fi

google_services="$(pnpm exec dotenv -p EXPO_PUBLIC_ANDROID_GOOGLE_SERVICES_FILE)"
node -e '
  const [source, packageName] = process.argv.slice(1);
  const config = JSON.parse(require("fs").readFileSync(source, "utf8"));
  config.client[0].client_info.android_client_info.package_name = packageName;
  console.log(JSON.stringify(config));
' "$google_services" "$APP_ID" > "$cache/google-services.json"

trap 'JAVA_HOME="$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home" android/gradlew --stop >/dev/null' EXIT

APP_NAME="Chatwoot Teste" \
APP_ANDROID_PACKAGE="$APP_ID" \
EXPO_PUBLIC_ANDROID_GOOGLE_SERVICES_FILE="./$cache/google-services.json" \
  scripts/build-android.sh arm64-v8a \
  --init-script "$PWD/e2e/android/test-variant.gradle" \
  -x lintVitalRelease # Lint refuses debuggable releases.

mv android/app/build/outputs/apk/release/my-chatwoot-arm64-v8a.apk "$apk"
echo "Test APK: $apk"

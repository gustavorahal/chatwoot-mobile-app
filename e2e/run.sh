#!/usr/bin/env bash
# Runs the flows on the emulator against the fake server.
# Usage: e2e/run.sh [flow...]    Example: e2e/run.sh voice-message failed-send
set -euo pipefail
. "$(dirname "$0")/env.sh"

ANDROID_SERIAL="${ANDROID_SERIAL:-$(adb devices | awk '/^emulator.*device$/ { print $1; exit }')}"
JAVA_HOME="${JAVA_HOME:-$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_SERIAL JAVA_HOME APP_ID
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DISABLE_UPDATE_CHECK=true

[[ -n "$ANDROID_SERIAL" ]] || { echo "Start an emulator first." >&2; exit 1; }
[[ -f "$apk" ]] || { echo "Run e2e/build.sh first." >&2; exit 1; }

[[ $# -gt 0 ]] || set -- $(cd e2e/flows && ls *.yaml | sed 's/\.yaml$//')
# The other flows start from the app data that the login flow saves.
if [[ " $* " == *" login "* || ! "$cache/signed-in.tar" -nt "$apk" ]]; then
  flows=(e2e/flows/login.yaml)
else
  flows=()
fi
for name in "$@"; do
  [[ "$name" == login ]] || flows+=("e2e/flows/$name.yaml")
done

out=e2e/out
rm -rf "$out"
mkdir -p "$out"

photos=/sdcard/Pictures/e2e
restore() {
  adb shell "settings put system font_scale 1.0; wm size reset; wm density reset; rm -rf $photos
    cmd connectivity airplane-mode disable
    cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural"
  adb reverse --remove tcp:3999
  kill "$server"
}
[[ -d "$cache/photos" ]] || node -e "require('./e2e/photos').createPhotos('$cache/photos')"
adb shell mkdir -p "$photos"
adb push "$cache/photos/." "$photos" > /dev/null
adb shell content call --uri content://media --method scan_volume --arg external_primary > /dev/null

node e2e/server.js > "$out/server.log" 2>&1 &
server=$!
trap restore EXIT

adb install -r "$apk" > /dev/null
adb reverse tcp:3999 tcp:3999 > /dev/null
# The same width in dp as a Galaxy S24 Ultra.
adb shell 'wm size 1080x2400; wm density 450'

SECONDS=0
status=0
~/.maestro/bin/maestro --udid "$ANDROID_SERIAL" test "${flows[@]}" -e APP_ID="$APP_ID" \
  --format junit --output "$out/report.xml" --test-output-dir "$out" --debug-output "$out/debug" \
  --flatten-debug-output || status=$?
# Maestro's own summary only says "Unknown error" when a script fails.
grep -ohE "Error: Expected .*" "$out/debug/maestro.log" | sort -u || true
echo "Finished in ${SECONDS}s. Details and screenshots: $PWD/$out"
exit $status

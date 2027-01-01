# Shared by build.sh and run.sh.
cd "$(dirname "${BASH_SOURCE[0]}")/.."
node_bin="$(fnm exec --using=.node-version node -p process.execPath 2>/dev/null || command -v node)"
PATH="$(dirname "$node_bin"):${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools:$PATH"
export PATH

cache=e2e/.cache
apk="$cache/test.apk"
# Installs next to the real app.
APP_ID="$(pnpm exec dotenv -p APP_ANDROID_PACKAGE)"
APP_ID="${APP_ID:-com.chatwoot.app}.teste"

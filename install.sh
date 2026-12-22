#!/bin/sh
# Installs the factory CLI in ~/.local/bin and the AI Factory desktop app,
# from the latest GitHub release. The repo is public: curl is enough.
#   curl -fsSL https://github.com/Better-call-Regis/ai-software-factory/releases/latest/download/install.sh | sh
set -eu

REPO=Better-call-Regis/ai-software-factory
BIN="$HOME/.local/bin"

fail() {
	echo "factory install: $*" >&2
	exit 1
}

case "$(uname -s)" in
Darwin) os=darwin ;;
Linux) os=linux ;;
*) fail "unsupported platform: $(uname -s) (macOS and Linux only)" ;;
esac
case "$(uname -m)" in
arm64 | aarch64) arch=arm64 ;;
x86_64 | amd64) arch=x64 ;;
*) fail "unsupported processor: $(uname -m) (arm64 and x64 only)" ;;
esac

command -v curl >/dev/null 2>&1 || fail "curl is missing: install it, then run this again"

name="factory-$os-$arch"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "Downloading $name…"
url="https://github.com/$REPO/releases/latest/download/$name"
curl -fsSL --retry 2 -o "$tmp/$name" "$url" || fail "cannot download $name from $url"
mkdir -p "$BIN"
mv "$tmp/$name" "$BIN/factory"
chmod +x "$BIN/factory"
if [ "$os" = darwin ]; then
	xattr -d com.apple.quarantine "$BIN/factory" 2>/dev/null || true
fi
echo "Installed $BIN/factory"

# The CLI installs the skills and the desktop app of its own release.
"$BIN/factory" update --app

case ":$PATH:" in
*":$BIN:"*) ;;
*) echo "Add $BIN to your PATH, for example: echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.zshrc" ;;
esac
echo "Next: open your coding agent in your project and type: /factory \"<your request>\" (\$factory in Codex)."

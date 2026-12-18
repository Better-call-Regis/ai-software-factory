#!/bin/sh
# Installs the factory CLI in ~/.local/bin and the AI Factory desktop app,
# from the latest GitHub release. Needs the GitHub CLI, signed in.
#   gh release download --repo Better-call-Regis/ai-software-factory --pattern install.sh --output - | sh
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

command -v gh >/dev/null 2>&1 || fail "the GitHub CLI (gh) is missing: install it from https://cli.github.com, then run gh auth login"
gh auth status >/dev/null 2>&1 || fail "the GitHub CLI is not signed in: run gh auth login"

name="factory-$os-$arch"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "Downloading $name…"
gh release download --repo "$REPO" --pattern "$name" --dir "$tmp" --clobber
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
echo "Next: run factory --init in your project's main repo."

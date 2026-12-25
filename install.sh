#!/bin/sh
set -eu

REPO="hu553in/garrote"
INSTALL_DIR="${GARROTE_INSTALL_DIR:-$HOME/.local/bin}"

fail() {
  printf "garrote install error: %s\n" "$1" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "required command '$1' not found"
}

need_cmd curl
need_cmd tar
need_cmd uname

OS_RAW="$(uname -s)"
case "$OS_RAW" in
  Darwin) OS="macos" ;;
  Linux)  OS="linux" ;;
  *)      fail "unsupported operating system: $OS_RAW (supported: macOS, Linux)" ;;
esac

ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
  arm64|aarch64) ARCH="arm64" ;;
  x86_64|amd64)  ARCH="x64" ;;
  *)             fail "unsupported architecture: $ARCH_RAW" ;;
esac

case "${OS}/${ARCH}" in
  macos/arm64|linux/x64) ;;
  *)
    fail "prebuilt binaries currently target macos/arm64 and linux/x64 (detected ${OS}/${ARCH}); build from source with 'blood build garrote.main --release -o garrote'"
    ;;
esac

if [ -n "${GARROTE_VERSION:-}" ]; then
  case "$GARROTE_VERSION" in
    v*) VERSION="$GARROTE_VERSION" ;;
    *)  VERSION="v$GARROTE_VERSION" ;;
  esac
else
  LATEST_URL="$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest")" || fail "failed to resolve latest release"
  VERSION="${LATEST_URL##*/}"
  case "$VERSION" in
    v*) ;;
    *)  fail "could not determine latest version from '$LATEST_URL' (set GARROTE_VERSION=v0.1.0 explicitly)" ;;
  esac
fi

case "$VERSION" in
  *[!0-9A-Za-z._-]*) fail "invalid version tag '$VERSION'" ;;
esac
BASE_URL="https://github.com/$REPO/releases/download/$VERSION"

ARCHIVE="garrote-${VERSION}-${OS}-${ARCH}.tar.gz"
TMPDIR_INST="$(mktemp -d "${TMPDIR:-/tmp}/garrote-install.XXXXXX")"
cleanup() {
  rm -rf "$TMPDIR_INST"
}
trap cleanup EXIT INT TERM

printf "Downloading %s (%s/%s)...\n" "$ARCHIVE" "$OS" "$ARCH"
curl -fsSL "$BASE_URL/$ARCHIVE" -o "$TMPDIR_INST/$ARCHIVE" || fail "failed to download $BASE_URL/$ARCHIVE"
curl -fsSL "$BASE_URL/SHA256SUMS.txt" -o "$TMPDIR_INST/SHA256SUMS.txt" || fail "failed to download $BASE_URL/SHA256SUMS.txt"

EXPECTED="$(awk -v file="$ARCHIVE" '$2 == file || $2 == ("*" file) { print $1; exit }' "$TMPDIR_INST/SHA256SUMS.txt")"
[ -n "$EXPECTED" ] || fail "no checksum entry for $ARCHIVE in SHA256SUMS.txt"

if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL="$(sha256sum "$TMPDIR_INST/$ARCHIVE" | awk '{print $1}')"
elif command -v shasum >/dev/null 2>&1; then
  ACTUAL="$(shasum -a 256 "$TMPDIR_INST/$ARCHIVE" | awk '{print $1}')"
else
  fail "neither sha256sum nor shasum found to verify archive checksum"
fi

if [ "$ACTUAL" != "$EXPECTED" ]; then
  fail "checksum mismatch for $ARCHIVE (expected $EXPECTED, got $ACTUAL)"
fi

tar -xzf "$TMPDIR_INST/$ARCHIVE" -C "$TMPDIR_INST" || fail "failed to extract $ARCHIVE"
[ -f "$TMPDIR_INST/garrote" ] || fail "archive did not contain 'garrote' binary"

mkdir -p "$INSTALL_DIR"
chmod 755 "$TMPDIR_INST/garrote"
mv -f "$TMPDIR_INST/garrote" "$INSTALL_DIR/garrote"

printf "Installed garrote %s to %s/garrote\n" "$VERSION" "$INSTALL_DIR"
case ":${PATH:-}:" in
  *":$INSTALL_DIR:"*) ;;
  *)
    printf "Note: %s is not in your PATH. Add it with:\n  export PATH=\"%s:\$PATH\"\n" "$INSTALL_DIR" "$INSTALL_DIR"
    ;;
esac

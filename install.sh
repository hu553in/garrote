#!/bin/sh
set -eu

REPO="hu553in/garrote"

fail() {
  printf "garrote install error: %s\n" "$1" >&2
  exit 1
}

if [ -n "${GARROTE_INSTALL_DIR:-}" ]; then
  INSTALL_DIR="$GARROTE_INSTALL_DIR"
elif [ -n "${HOME:-}" ]; then
  INSTALL_DIR="$HOME/.local/bin"
else
  fail "HOME is not set. Set GARROTE_INSTALL_DIR and retry."
fi

while [ "$INSTALL_DIR" != "/" ]; do
  case "$INSTALL_DIR" in
  */) INSTALL_DIR="${INSTALL_DIR%/}" ;;
  *) break ;;
  esac
done

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "required command '$1' not found. Install '$1' and retry."
}

need_cmd awk
need_cmd curl
need_cmd mktemp
need_cmd tar
need_cmd uname

if command -v sha256sum >/dev/null 2>&1; then
  SHA_TOOL="sha256sum"
elif command -v shasum >/dev/null 2>&1; then
  SHA_TOOL="shasum"
else
  fail "neither sha256sum nor shasum found. Install one to verify archive checksums."
fi

OS_RAW="$(uname -s)"
case "$OS_RAW" in
Darwin) OS="macos" ;;
Linux) OS="linux" ;;
*) fail "unsupported operating system '$OS_RAW'. Supported systems are macOS and Linux." ;;
esac

ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
arm64 | aarch64) ARCH="arm64" ;;
x86_64 | amd64) ARCH="x64" ;;
*)
  fail "unsupported architecture '$ARCH_RAW'. Prebuilt archives target macOS arm64 and Linux x86-64."
  ;;
esac

case "${OS}/${ARCH}" in
macos/arm64 | linux/x64) ;;
linux/arm64)
  fail "no prebuilt binary for linux/arm64. See https://github.com/$REPO#build-from-source for build instructions."
  ;;
*)
  fail "no prebuilt binary for ${OS}/${ARCH}. Prebuilt archives target macos/arm64 and linux/x64."
  ;;
esac

if [ -n "${GARROTE_VERSION:-}" ]; then
  case "$GARROTE_VERSION" in
  v*) VERSION="$GARROTE_VERSION" ;;
  *) VERSION="v$GARROTE_VERSION" ;;
  esac
else
  LATEST_URL="$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest")" || fail "failed to resolve latest release. Check your network connection or set GARROTE_VERSION=vX.Y.Z."
  VERSION="${LATEST_URL##*/}"
  case "$VERSION" in
  v*) ;;
  *) fail "could not determine latest version from '$LATEST_URL'. Set GARROTE_VERSION=vX.Y.Z and retry." ;;
  esac
fi

case "$VERSION" in
*[!0-9A-Za-z._-]*) fail "invalid version tag '$VERSION'. Use a release tag such as v0.1.0." ;;
esac
BASE_URL="https://github.com/$REPO/releases/download/$VERSION"

ARCHIVE="garrote-${VERSION}-${OS}-${ARCH}.tar.gz"
DEST="$INSTALL_DIR/garrote"
if [ -d "$DEST" ]; then
  fail "destination '$DEST' is a directory. Remove it or set GARROTE_INSTALL_DIR to another directory."
fi

TMPDIR_INST="$(mktemp -d "${TMPDIR:-/tmp}/garrote-install.XXXXXX")"
STAGE=""
cleanup() {
  rm -rf "$TMPDIR_INST"
  if [ -n "$STAGE" ]; then
    rm -f "$STAGE"
  fi
}
trap 'cleanup' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

printf "Downloading %s...\n" "$ARCHIVE"
for FILE in "$ARCHIVE" "SHA256SUMS.txt"; do
  curl -fsSL "$BASE_URL/$FILE" -o "$TMPDIR_INST/$FILE" || fail "failed to download $BASE_URL/$FILE. Check your network connection and that release '$VERSION' exists."
done

EXPECTED="$(awk -v file="$ARCHIVE" '$2 == file || $2 == ("*" file) { print $1; exit }' "$TMPDIR_INST/SHA256SUMS.txt")"
[ -n "$EXPECTED" ] || fail "no checksum entry for $ARCHIVE in SHA256SUMS.txt"

if [ "$SHA_TOOL" = "sha256sum" ]; then
  ACTUAL="$(sha256sum <"$TMPDIR_INST/$ARCHIVE" | awk '{print $1}')"
else
  ACTUAL="$(shasum -a 256 <"$TMPDIR_INST/$ARCHIVE" | awk '{print $1}')"
fi

if [ "$ACTUAL" != "$EXPECTED" ]; then
  fail "checksum mismatch for $ARCHIVE (expected $EXPECTED, got $ACTUAL)"
fi

tar -xzf "$TMPDIR_INST/$ARCHIVE" -C "$TMPDIR_INST" || fail "failed to extract $ARCHIVE"
[ -f "$TMPDIR_INST/garrote" ] || fail "archive did not contain 'garrote' binary"

mkdir -p "$INSTALL_DIR"
[ -d "$DEST" ] && fail "destination '$DEST' is a directory."
STAGE="$(mktemp "$INSTALL_DIR/.garrote.XXXXXX")"
cp "$TMPDIR_INST/garrote" "$STAGE"
chmod 755 "$STAGE"
BUILT_VERSION="$("$STAGE" --version)" || fail "the downloaded binary cannot run on this system. Prebuilt binaries target macOS 15+ arm64 and Linux x86-64 with glibc."
[ "$BUILT_VERSION" = "garrote ${VERSION#v}" ] || fail "expected garrote ${VERSION#v}, got '$BUILT_VERSION'."
mv -f "$STAGE" "$DEST"
STAGE=""

printf "Installed garrote %s to %s\n" "$VERSION" "$DEST"
case ":${PATH:-}:" in
*":$INSTALL_DIR:"*) ;;
*)
  printf "Note: %s is not in your PATH. Add this line to your shell profile and open a new terminal:\n  export PATH=\"%s:\$PATH\"\n" "$INSTALL_DIR" "$INSTALL_DIR"
  ;;
esac

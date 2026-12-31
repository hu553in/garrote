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
ARCH_RAW="$(uname -m)"
case "$OS_RAW/$ARCH_RAW" in
Darwin/arm64 | Darwin/aarch64) TARGET="macos-arm64" ;;
Linux/x86_64 | Linux/amd64) TARGET="linux-x64" ;;
Linux/arm64 | Linux/aarch64) TARGET="linux-arm64" ;;
*) fail "no prebuilt binary for $OS_RAW/$ARCH_RAW. Prebuilt archives target macOS arm64, Linux x86-64, and Linux arm64." ;;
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

ARCHIVE="garrote-${VERSION}-${TARGET}.tar.gz"
DEST="$INSTALL_DIR/garrote"
if [ -d "$DEST" ]; then
  fail "destination '$DEST' is a directory. Remove it or set GARROTE_INSTALL_DIR to another directory."
fi

TMPDIR_INST="$(mktemp -d "${TMPDIR:-/tmp}/garrote-install.XXXXXX")"
STAGE=""
cleanup() {
  rm -rf "$TMPDIR_INST"
  if [ -n "$STAGE" ]; then
    rm -rf "$STAGE"
  fi
}
trap 'cleanup' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

download() {
  curl -fsSL "$BASE_URL/$1" -o "$TMPDIR_INST/$1" || fail "failed to download $BASE_URL/$1. Check your network connection and that release '$VERSION' exists."
}

download SHA256SUMS.txt
EXPECTED="$(awk -v file="$ARCHIVE" '$2 == file || $2 == ("*" file) { print $1 }' "$TMPDIR_INST/SHA256SUMS.txt")"
[ -n "$EXPECTED" ] || fail "release '$VERSION' has no prebuilt binary for $TARGET (missing $ARCHIVE in SHA256SUMS.txt). See https://github.com/$REPO#build-from-source for build instructions."

printf "Downloading %s...\n" "$ARCHIVE"
download "$ARCHIVE"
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
[ -s "$TMPDIR_INST/LICENSE" ] || fail "archive did not contain a license"

mkdir -p "$INSTALL_DIR"
[ -d "$DEST" ] && fail "destination '$DEST' is a directory."
[ -d "$DEST.LICENSE" ] && fail "destination '$DEST.LICENSE' is a directory."
STAGE="$(mktemp -d "$INSTALL_DIR/.garrote.XXXXXX")"
cp "$TMPDIR_INST/garrote" "$STAGE/garrote"
chmod 755 "$STAGE/garrote"
BUILT_VERSION="$("$STAGE/garrote" --version)" || fail "the downloaded binary cannot run on this system. Check the system requirements for $VERSION."
[ "$BUILT_VERSION" = "garrote ${VERSION#v}" ] || fail "expected garrote ${VERSION#v}, got '$BUILT_VERSION'."
{
  cat "$TMPDIR_INST/LICENSE"
  if [ -f "$TMPDIR_INST/NOTICE" ]; then
    printf '\n'
    cat "$TMPDIR_INST/NOTICE"
  fi
} >"$STAGE/garrote.LICENSE"
chmod 644 "$STAGE/garrote.LICENSE"

PREVIOUS_LICENSE=""
if [ -L "$DEST.LICENSE" ] || [ -f "$DEST.LICENSE" ]; then
  PREVIOUS_LICENSE="$STAGE/previous.LICENSE"
  (
    umask 000
    cp -P "$DEST.LICENSE" "$PREVIOUS_LICENSE"
  )
elif [ -e "$DEST.LICENSE" ]; then
  fail "destination '$DEST.LICENSE' is not a regular file or symlink."
fi
mv -f "$STAGE/garrote.LICENSE" "$DEST.LICENSE"
if ! mv -f "$STAGE/garrote" "$DEST"; then
  if [ -n "$PREVIOUS_LICENSE" ]; then
    mv -f "$PREVIOUS_LICENSE" "$DEST.LICENSE"
  else
    rm -f "$DEST.LICENSE"
  fi
  exit 1
fi

printf "Installed garrote %s to %s\n" "$VERSION" "$DEST"
case ":${PATH:-}:" in
*":$INSTALL_DIR:"*) ;;
*)
  printf "Note: %s is not in your PATH. Add this line to your shell profile and open a new terminal:\n  export PATH=\"%s:\$PATH\"\n" "$INSTALL_DIR" "$INSTALL_DIR"
  ;;
esac

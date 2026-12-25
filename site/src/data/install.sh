#!/bin/sh
set -eu

REPO="hu553in/garrote"
INSTALL_DIR="${GARROTE_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${GARROTE_VERSION:-latest}"

uname_s=$(uname -s)
uname_m=$(uname -m)

case "$uname_s" in
  Darwin) os="macos" ;;
  Linux) os="linux" ;;
  *)
    printf 'garrote: unsupported OS: %s\n' "$uname_s" >&2
    exit 1
    ;;
esac

case "$uname_m" in
  arm64|aarch64) arch="arm64" ;;
  x86_64|amd64) arch="x64" ;;
  *)
    printf 'garrote: unsupported architecture: %s\n' "$uname_m" >&2
    exit 1
    ;;
esac

if [ "$os" = "macos" ] && [ "$arch" != "arm64" ]; then
  printf 'garrote: v0.1 releases for macOS target Apple Silicon (arm64).\n' >&2
  exit 1
fi

if [ "$VERSION" = "latest" ]; then
  base_url="https://github.com/${REPO}/releases/latest/download"
  tag=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest" | sed 's#.*/tag/##')
  if [ -z "$tag" ] || [ "$tag" = "latest" ]; then
    printf 'garrote: failed to resolve latest release tag from GitHub.\n' >&2
    exit 1
  fi
else
  case "$VERSION" in
    v*) tag="$VERSION" ;;
    *) tag="v${VERSION}" ;;
  esac
  base_url="https://github.com/${REPO}/releases/download/${tag}"
fi

archive="garrote-${tag}-${os}-${arch}.tar.gz"
tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT INT TERM

printf 'Downloading %s (%s/%s)...\n' "$archive" "$os" "$arch" >&2
curl -fsSL "${base_url}/${archive}" -o "${tmpdir}/${archive}"
curl -fsSL "${base_url}/SHA256SUMS.txt" -o "${tmpdir}/SHA256SUMS.txt"

expected=$(awk -v file="$archive" '$2 == file || $2 == "*" file { print $1; exit }' "${tmpdir}/SHA256SUMS.txt")
if [ -z "$expected" ]; then
  printf 'garrote: checksum entry missing for %s\n' "$archive" >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  actual=$(sha256sum "${tmpdir}/${archive}" | awk '{ print $1 }')
elif command -v shasum >/dev/null 2>&1; then
  actual=$(shasum -a 256 "${tmpdir}/${archive}" | awk '{ print $1 }')
else
  printf 'garrote: sha256sum or shasum is required for integrity verification.\n' >&2
  exit 1
fi

if [ "$actual" != "$expected" ]; then
  printf 'garrote: SHA-256 mismatch for %s\n  expected: %s\n  actual:   %s\n' "$archive" "$expected" "$actual" >&2
  exit 1
fi

mkdir -p "$INSTALL_DIR"
tar -xzf "${tmpdir}/${archive}" -C "$tmpdir"
install -m 755 "${tmpdir}/garrote" "${INSTALL_DIR}/garrote"

printf 'Installed garrote %s to %s/garrote\n' "$tag" "$INSTALL_DIR" >&2
case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) ;;
  *) printf 'Add %s to PATH to run garrote directly.\n' "$INSTALL_DIR" >&2 ;;
esac

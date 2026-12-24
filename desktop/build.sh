#!/usr/bin/env bash
# Builds the Windows installer. Paths of this computer are left out, so the program says nothing about who built it.
set -euo pipefail
cd "$(dirname "$0")"
native() {
  if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi
}
flags=(
  "--remap-path-prefix=$(native "${CARGO_HOME:-$HOME/.cargo}")=/cargo"
  "--remap-path-prefix=$(native "$(dirname "$PWD")")=/noidsafe"
  "--remap-path-prefix=$(native "$HOME")=/home"
)
CARGO_ENCODED_RUSTFLAGS=$(IFS=$'\x1f'; echo "${flags[*]}")
export CARGO_ENCODED_RUSTFLAGS
npx tauri build "$@"
cd target/release/bundle/nsis && sha256sum ./*_"$(node -p "require('../../../../tauri.conf.json').version")"_*.exe

#!/usr/bin/env bash
# Builds app/public/core.wasm. Paths of this computer are left out, so the result says nothing about who built it.
set -euo pipefail
cd "$(dirname "$0")"
native() {
  if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi
}
flags=(
  "--remap-path-prefix=$(native "${CARGO_HOME:-$HOME/.cargo}")=/cargo"
  "--remap-path-prefix=$(native "$PWD")=/core"
  "--remap-path-prefix=$(native "$HOME")=/home"
)
CARGO_ENCODED_RUSTFLAGS=$(IFS=$'\x1f'; echo "${flags[*]}")
export CARGO_ENCODED_RUSTFLAGS
CARGO_TARGET_DIR=target/w cargo build --release --locked --lib --target wasm32-unknown-unknown
cp target/w/wasm32-unknown-unknown/release/noidsafe_core.wasm ../app/public/core.wasm
ls -l ../app/public/core.wasm

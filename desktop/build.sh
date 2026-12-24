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

# The web app, with the address of its server for the encrypted lists. Without SERVER the app reads only public nodes and its own.
rm -rf target/public
mkdir -p target
cp -r ../app/public target/public
if [ -n "${SERVER:-}" ]; then
  [[ "$SERVER" == https://* ]] || { echo "SERVER must start with https://"; exit 1; }
  echo "export const SERVER = '$SERVER';" > target/public/js/config.js
fi
touch src/main.rs # the web app is built into the program, so a change there needs a new one
npx tauri build --config '{"build":{"frontendDist":"target/public"}}' "$@"
cd target/release/bundle/nsis && sha256sum ./*_"$(node -p "require('../../../../tauri.conf.json').version")"_*.exe

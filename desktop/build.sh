#!/usr/bin/env bash
# Builds the Windows installer, or on a Mac the disk image:   ./build.sh --target aarch64-apple-darwin   (or x86_64-apple-darwin)
# Paths of this computer are left out, so the program says nothing about who built it.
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
# Without our public update key this app could never check an update, so it could never get one.
[ -n "${UPDATE_TEST:-}" ] || node -e "process.exit(require('./tauri.conf.json').plugins.updater.pubkey ? 0 : 1)" || {
  echo "Put the public update key in tauri.conf.json first."
  exit 1
}
touch src/main.rs # the web app is built into the program, so a change there needs a new one
npx tauri build --config '{"build":{"frontendDist":"target/public"}}' "$@"
if [ "$(uname)" = Darwin ]; then
  # Installed apps update from this file. COPYFILE_DISABLE keeps hidden extra files of macOS out of it.
  for app in target/*/release/bundle/macos/NoidSafe.app; do
    COPYFILE_DISABLE=1 tar -czf "$app.tar.gz" -C "$(dirname "$app")" NoidSafe.app
  done
  shasum -a 256 target/*/release/bundle/{dmg/*.dmg,macos/*.app.tar.gz}
  exit
fi
cd target/release/bundle/nsis && sha256sum ./*_"$(node -p "require('../../../../tauri.conf.json').version")"_*.exe

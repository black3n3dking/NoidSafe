#!/usr/bin/env bash
# Puts the official Parano1d node (Apache-2.0) into bin/, after checking it is the exact file NoidSafe was tested with.
#   ./get-node.sh parano1d-core-v2.1.0-windows-x86_64.zip     (download it from the official Parano1d release page)
# For a Mac it is one of the two files that end in macos-aarch64.tar.gz and macos-x86_64.tar.gz.
set -euo pipefail
cd "$(dirname "$0")"
FILE=${1:?path to the official file}
check() {
  if command -v sha256sum > /dev/null; then echo "$1 *$2" | sha256sum -c -; else echo "$1  $2" | shasum -a 256 -c -; fi
}
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT

case $FILE in
  *windows-x86_64.zip)
    check 5c6064842904990608680eae863ba7684e602d1c265e68fcc5d39bbf3aac0bc6 "$FILE"
    unzip -q "$FILE" -d "$T"
    cp "$(find "$T" -name parano1d.exe | head -1)" bin/parano1d-x86_64-pc-windows-msvc.exe
    check 6c4cca510ad9507ec152b0a03818bbc8faaa82c4764633a4bc0252d8e8cdf64b bin/parano1d-x86_64-pc-windows-msvc.exe
    exit
    ;;
  *macos-aarch64.tar.gz)
    check 528acdda17c9dab9e9f7d5411b2f624893aae6ce49e7f15df83f18720bb12a0f "$FILE"
    TARGET=aarch64-apple-darwin
    ;;
  *macos-x86_64.tar.gz)
    check 2eb5ac54e297f1522e3d29670db1dc6d660a8734bc4d099234b5ac0dd4a50466 "$FILE"
    TARGET=x86_64-apple-darwin
    ;;
  *) echo "Not one of the files for Windows or macOS."; exit 1 ;;
esac
tar -xz -C "$T" < "$FILE"
cp "$(find "$T" -type f -name parano1d | head -1)" bin/parano1d-$TARGET
chmod +x bin/parano1d-$TARGET

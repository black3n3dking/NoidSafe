#!/usr/bin/env bash
# Puts the official Parano1d node (Apache-2.0) into bin/, after checking it is the exact file NoidSafe was tested with.
#   ./get-node.sh parano1d-core-v2.1.0-windows-x86_64.zip     (download it from the official Parano1d release page)
set -euo pipefail
cd "$(dirname "$0")"
echo "5c6064842904990608680eae863ba7684e602d1c265e68fcc5d39bbf3aac0bc6 *${1:?path to the official zip}" | sha256sum -c -
T=$(mktemp -d); unzip -q "$1" -d "$T"; cp "$(find "$T" -name parano1d.exe | head -1)" bin/parano1d-x86_64-pc-windows-msvc.exe
echo "6c4cca510ad9507ec152b0a03818bbc8faaa82c4764633a4bc0252d8e8cdf64b *bin/parano1d-x86_64-pc-windows-msvc.exe" | sha256sum -c -

#!/usr/bin/env bash
# Installs a disk image like a person does, clicks through the first pages as a guest, and takes pictures. Then the app is ended the hard
# way, and its node has to end too.   bash scripts/try-mac.sh <file.dmg> <NoidSafe | NoidSafe Lite> <folder for the pictures>
set -euo pipefail
image=$1 name=$2 pictures=$3
press="$(cd "$(dirname "$0")" && pwd)/press.applescript"
place=$(mktemp -d)
mkdir -p "$pictures"

hdiutil verify "$image"
hdiutil attach -nobrowse -readonly -mountpoint "$place/image" "$image"
cp -R "$place/image/$name.app" "$place/"
hdiutil detach "$place/image"
app="$place/$name.app"
codesign --verify --deep --strict "$app"

lite=
if [ "$name" = "NoidSafe Lite" ]; then lite=1; fi
if [ -n "$lite" ] && [ -e "$app/Contents/MacOS/parano1d" ]; then
  echo "::error::NoidSafe Lite has a node inside."
  exit 1
fi

open "$app"
sleep 30
screencapture -x "$pictures/1-start.png" || echo "No picture."
n=1
for button in "Continue as guest" "Settings" "Network" "Assets" "Help"; do
  n=$((n + 1))
  why=$(osascript "$press" "$button" 2>&1) || echo "::warning::Could not press $button. $(echo "$why" | tr '\n' ' ' | cut -c1-900)"
  sleep 3
  screencapture -x "$pictures/$n-$button.png" || true
done

pgrep -x noidsafe
if [ -z "$lite" ]; then pgrep -x parano1d; fi
pkill -9 -x noidsafe
sleep 5
if pgrep -x parano1d; then
  echo "::error::A node is running that should not."
  exit 1
fi

#!/usr/bin/env bash
# Builds the Android app with the SDK's own tools. No Gradle needed.
#   ./build.sh https://your-noidsafe-server        release (unsigned unless KEYSTORE, KEY_ALIAS and KEYSTORE_PASS are set)
#   ./build.sh https://your-noidsafe-server debug  test build, which may also use a server without https
# That is NoidSafe Lite. A last word `node` makes the app with the Parano1d node inside. They have different ids, so both fit on one phone.
set -euo pipefail
cd "$(dirname "$0")"

SERVER=${1:?server address}
KIND=release
NAME=NoidSafe-Lite
TITLE='NoidSafe Lite'
APP=app.noidsafe.lite
for word in "${@:2}"; do
  case $word in
    release | debug) KIND=$word ;;
    node)
      NAME=NoidSafe_node
      TITLE=NoidSafe
      APP=app.noidsafe
      ;;
    *) echo "Not understood: $word"; exit 1 ;;
  esac
done
SDK=${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}
TOOLS=$SDK/build-tools/36.0.0
JAR=$SDK/platforms/android-36/android.jar
OUT=build/$KIND

if [ "$KIND" != debug ] && [[ "$SERVER" != https://* ]]; then
  echo "A release needs an https server."
  exit 1
fi

# The web app, with the address of its server. The phone needs no service worker.
mkdir -p "$OUT"/{gen/app/noidsafe,assets,classes,res/xml}
rm -rf "$OUT"/assets/public "$OUT"/classes/*
cp -r ../app/public "$OUT"/assets/public
rm -f "$OUT"/assets/public/sw.js
cp ../LICENSE ../LICENSE-COMMERCIAL.md ../NOTICE ../desktop/bin/PARANO1D-* "$OUT"/assets/
cat > "$OUT"/assets/public/js/config.js <<EOF
export const SERVER = '$SERVER';
export const LITE = false; // the phone's own code knows whether there is a node inside
EOF

# Where the app looks for newer versions of itself. Only a test build can look elsewhere.
RELEASES=https://github.com/black3n3dking/NoidSafe/releases
if [ "$KIND" = debug ]; then RELEASES=${TEST_RELEASES:-$RELEASES}; fi

# What the app may load and reach.
CSP="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'"
CSP="$CSP; connect-src 'self' https: $SERVER; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'"
cat > "$OUT"/gen/app/noidsafe/BuildInfo.java <<EOF
package app.noidsafe;

final class BuildInfo {
  static final String APP = "$APP";
  static final boolean LITE = $([ $NAME = NoidSafe-Lite ] && echo true || echo false);
  static final String CSP = "$CSP";
  static final String RELEASES = "$RELEASES";
  static final boolean DEBUG = $([ "$KIND" = debug ] && echo true || echo false);
}
EOF

# Only the test build may talk to a server without https. The node inside the app never leaves the phone, so it needs none.
CLEAR=false
DEBUG=()
if [ "$KIND" = debug ]; then
  CLEAR=true
  DEBUG=(--debug-mode)
fi
cat > "$OUT"/res/xml/network.xml <<EOF
<network-security-config>
  <base-config cleartextTrafficPermitted="$CLEAR"/>
  <domain-config cleartextTrafficPermitted="true"><domain>127.0.0.1</domain></domain-config>
</network-security-config>
EOF

# Pictures and texts, then the code, then everything in one file.
"$TOOLS"/aapt2 compile --dir res -o "$OUT"/res.zip
"$TOOLS"/aapt2 compile --dir "$OUT"/res -o "$OUT"/network.zip
OTHER=()
if [ $NAME = NoidSafe-Lite ]; then
  "$TOOLS"/aapt2 compile --dir res-lite -o "$OUT"/lite.zip
  OTHER=(-R "$OUT"/lite.zip) # its own icon
fi
sed -e "s/android:label=\"NoidSafe\"/android:label=\"$TITLE\"/" -e "s/android:authorities=\"app.noidsafe/android:authorities=\"$APP/" \
  AndroidManifest.xml > "$OUT"/AndroidManifest.xml
"$TOOLS"/aapt2 link -o "$OUT"/base.apk --java "$OUT"/gen -I "$JAR" --manifest "$OUT"/AndroidManifest.xml --rename-manifest-package $APP \
  "${DEBUG[@]}" "${OTHER[@]}" "$OUT"/res.zip "$OUT"/network.zip

javac -Xlint:-options -source 11 -target 11 -classpath "$JAR" -d "$OUT"/classes \
  src/app/noidsafe/*.java "$OUT"/gen/app/noidsafe/*.java
java -cp "$TOOLS"/lib/d8.jar com.android.tools.r8.D8 --release --min-api 28 --lib "$JAR" \
  --output "$OUT" "$OUT"/classes/app/noidsafe/*.class

# The node, made by node/build.sh. Phones get the one for their processors, and the test build the emulator's unless ABI says otherwise.
ABIS=(arm64-v8a)
if [ "$KIND" = debug ]; then ABIS=("${ABI:-x86_64}"); fi
rm -rf "$OUT"/lib
if [ $NAME = NoidSafe_node ]; then
  for abi in "${ABIS[@]}"; do
    [ -f "build/node/$abi/libparano1d.so" ] || { echo "Build the node first: node/build.sh"; exit 1; }
    mkdir -p "$OUT/lib/$abi"
    cp "build/node/$abi/libparano1d.so" "$OUT/lib/$abi/"
  done
fi

(cd "$OUT" && jar uf base.apk classes.dex assets $([ -d lib ] && echo lib))
"$TOOLS"/zipalign -f 4 "$OUT"/base.apk "$OUT"/$NAME.apk

sign() { java -jar "$TOOLS"/lib/apksigner.jar sign "$@" "$OUT"/$NAME.apk; }

if [ "$KIND" = debug ]; then
  # A throwaway key for this computer. Its password protects nothing.
  [ -f build/debug.keystore ] || keytool -genkeypair -keystore build/debug.keystore -storepass android -keypass android \
    -alias debug -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=NoidSafe test build" 2>/dev/null
  sign --ks build/debug.keystore --ks-pass pass:android
elif [ -n "${KEYSTORE:-}" ]; then
  sign --ks "$KEYSTORE" --ks-key-alias "$KEY_ALIAS" --ks-pass env:KEYSTORE_PASS
else
  echo "Not signed. Set KEYSTORE, KEY_ALIAS and KEYSTORE_PASS to sign it."
fi
ls -l "$OUT"/$NAME.apk

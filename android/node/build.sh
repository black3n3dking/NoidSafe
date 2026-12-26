#!/usr/bin/env bash
# Builds the Parano1d node (Apache-2.0) for Android, because there is no official one. In the Android app it is off until
# somebody switches it on.
#   SOURCE=<unpacked source of Parano1d v2.1.0> PACKS=<folder with the three unpacked history-step-pack archives of that release> \
#   NDK=<Android NDK r28c> LIBCLANG_PATH=<folder with libclang> [QUICK=1] ./build.sh [aarch64|x86_64]
# The source is the official one with android.patch, which only changes what Android does not allow: how names are looked up, which
# allocator is used, hard links, and how much room the database reserves.
set -euo pipefail
cd "$(dirname "$0")"
native() {
  if command -v cygpath >/dev/null; then cygpath -m "$1"; else echo "$1"; fi
}
: "${LIBCLANG_PATH:?}"
export LIBCLANG_PATH
OUT=$PWD/../build/node
SOURCE=$(native "${SOURCE:?}")
PACKS=$(native "${PACKS:?}")
CPU=${1:-aarch64}
case $CPU in
  aarch64) ABI=arm64-v8a ;;
  x86_64) ABI=x86_64 ;; # only for the emulator
  *) echo "aarch64 or x86_64"; exit 1 ;;
esac

# The official archives list their own files. Nothing else may go into the node.
for pack in v1 v2 v21; do (cd "$PACKS/history-step-pack-$pack" && sha256sum --quiet -c SHA256SUMS); done
set -a
for pack in v1 v2 v21; do . "$PACKS/history-step-pack-$pack/pins.env"; done
NOID_HISTORY_STEP_PACK_DIR=$PACKS/history-step-pack-v1
NOID_V2_PACK_DIR=$PACKS/history-step-pack-v2
NOID_V21_PACK_DIR=$PACKS/history-step-pack-v21
NOID_RETIREMENT_KEYS_DIR=$NOID_V2_PACK_DIR/retirement-keys
if [ -n "${QUICK:-}" ]; then
  # Trusts the list of checked proof files in the official archives, as Parano1d's own release script can. Without QUICK they are all
  # checked again here, which takes about half an hour.
  NOID_PRECHECKED_MATRIX_PACKS=1
  NOID_V2_MATRIX_CHECKS_SHA256=$(sha256sum <"$NOID_V2_PACK_DIR/matrix-checks.json" | cut -c1-64)
  NOID_V21_MATRIX_CHECKS_SHA256=$(sha256sum <"$NOID_V21_PACK_DIR/matrix-checks.json" | cut -c1-64)
fi
set +a

(cd "$SOURCE" && { patch -p1 -R --dry-run -s -f <"$OLDPWD/android.patch" >/dev/null || patch -p1 <"$OLDPWD/android.patch"; })

TOOLS=$(native "$(echo "${NDK:?}"/toolchains/llvm/prebuilt/*)")
EXE=$([ -f "$TOOLS/bin/clang.exe" ] && echo .exe || true)
TARGET=$CPU-linux-android
API=28
UPPER=$(echo "${TARGET//-/_}" | tr a-z A-Z)
UNDER=${TARGET//-/_}
HERE=$(native "$SOURCE")
CARGO=$(native "${CARGO_HOME:-$HOME/.cargo}")

# Paths of this computer are left out, so the program says nothing about who built it.
hide="-ffile-prefix-map=$HERE=/node -ffile-prefix-map=$CARGO=/cargo"
export "CC_$UNDER=$TOOLS/bin/clang$EXE" "CXX_$UNDER=$TOOLS/bin/clang++$EXE" "AR_$UNDER=$TOOLS/bin/llvm-ar$EXE"
export "CFLAGS_$UNDER=--target=$TARGET$API $hide" "CXXFLAGS_$UNDER=--target=$TARGET$API $hide"
export "CARGO_TARGET_${UPPER}_LINKER=$TOOLS/bin/clang$EXE"
export "BINDGEN_EXTRA_CLANG_ARGS_$UNDER=--target=$TARGET$API -include '$(native "$PWD/size.h")' --sysroot=$TOOLS/sysroot -isystem $(native "$(echo "$TOOLS"/lib/clang/*/include)")"
# The database and the hashing look up what the processor can do. That part is in the NDK's own library, which Rust does not add.
flags=("-Clink-arg=--target=$TARGET$API" "-Cstrip=symbols")
flags+=("-Clink-arg=$(native "$(echo "$TOOLS"/lib/clang/*/lib/linux/libclang_rt.builtins-"$CPU"-android.a)")")
for from in "$HERE=/node" "$CARGO=/cargo" "$(native "$HOME")=/home"; do
  flags+=("--remap-path-prefix=$from" "--remap-path-prefix=${from//\//\\}")
done
CARGO_ENCODED_RUSTFLAGS=$(IFS=$'\x1f'; echo "${flags[*]}")
export CARGO_ENCODED_RUSTFLAGS

# On Windows the database library asks for libraries of Windows, whatever it is built for. These are left out again.
if [ -n "$EXE" ]; then export CCC_OVERRIDE_OPTIONS='# x-lntdll x-luser32 x-lkernel32 x-ladvapi32 x-lole32'; fi

(cd "$SOURCE" && cargo +1.96.0 build --locked --release --target "$TARGET" -p noid_node --bin parano1d --features retired-history)
mkdir -p "$OUT/$ABI"
cp "${CARGO_TARGET_DIR:-$SOURCE/target}/$TARGET/release/parano1d" "$OUT/$ABI/libparano1d.so" # Android only runs programs that are named like this
sha256sum "$OUT/$ABI/libparano1d.so"

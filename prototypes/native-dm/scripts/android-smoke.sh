#!/usr/bin/env bash
# Apple silicon with the arm64 API 35 system image and NDK preinstalled.
set -euo pipefail
cd "$(dirname "$0")/.."
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Library/Android/sdk}
ndk=${ANDROID_NDK_HOME:-$ANDROID_HOME/ndk/27.1.12297006}
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$ndk/toolchains/llvm/prebuilt/darwin-x86_64/bin/aarch64-linux-android24-clang"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
cargo build --locked --release --target aarch64-linux-android --example peer
cargo test --locked --release --target aarch64-linux-android --test exchange --no-run --message-format=json > target/android-build.jsonl
binary=$(node --input-type=module -e '
  import { readFileSync } from "node:fs"
  const rows = readFileSync("target/android-build.jsonl", "utf8").trim().split("\n").map(JSON.parse)
  console.log(rows.find(row => row.target?.name === "exchange" && row.executable).executable)
')
work=$(mktemp -d "$PWD/target/android.XXXXXX")
export ANDROID_USER_HOME=$work/user ANDROID_EMULATOR_HOME=$work/user ANDROID_AVD_HOME=$work/avd
mkdir -p "$ANDROID_USER_HOME" "$ANDROID_AVD_HOME"
name=m0-$$
export ANDROID_ADB_SERVER_PORT=15037
port=5582
for p in "$ANDROID_ADB_SERVER_PORT" "$port" "$((port+1))"; do
  if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null; then echo "Busy port $p" >&2; exit 1; fi
done
echo no | avdmanager create avd -n "$name" -k 'system-images;android-35;google_apis;arm64-v8a'
adb -P "$ANDROID_ADB_SERVER_PORT" start-server
emulator -avd "$name" -port "$port" -no-snapshot -no-boot-anim -no-window -no-audio -no-metrics -gpu swiftshader_indirect > "$work/emulator.log" 2>&1 &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" || true
  adb -P "$ANDROID_ADB_SERVER_PORT" kill-server
  avdmanager delete avd -n "$name"
}
trap cleanup EXIT
test_device() { adb -P "$ANDROID_ADB_SERVER_PORT" -s "emulator-$port" "$@"; }
for ((i=0;i<150;i++)); do
  kill -0 "$pid" || { tail "$work/emulator.log"; exit 1; }
  if [[ $(test_device shell getprop sys.boot_completed 2>/dev/null) == 1 ]]; then break; fi
  sleep 1
done
# Only copy or execute anything on the exact new emulator.
[[ $(test_device emu avd name | head -1) == "$name" ]]
[[ $(test_device shell getprop sys.boot_completed) == 1 ]]
test_device push "$binary" /data/local/tmp/exchange
test_device shell chmod 700 /data/local/tmp/exchange
test_device shell /data/local/tmp/exchange
test_device push target/aarch64-linux-android/release/examples/peer /data/local/tmp/peer
test_device shell chmod 700 /data/local/tmp/peer
host_s=$(date +%s)
device_s=$(test_device shell date +%s)
echo "Device clock minus host clock: $((device_s - host_s)) s"
node scripts/peer-smoke.mjs adb -P "$ANDROID_ADB_SERVER_PORT" -s "emulator-$port" shell -T /data/local/tmp/peer

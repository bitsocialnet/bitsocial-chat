#!/usr/bin/env bash
# Apple silicon, Xcode and an installed runtime. Never select a user's device.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --locked --release --target aarch64-apple-ios --example peer
cargo build --locked --release --target aarch64-apple-ios-sim --example peer
cargo test --locked --release --target aarch64-apple-ios-sim --test exchange --no-run
setdir=$(mktemp -d "$PWD/target/simulators.XXXXXX")
simctl() { xcrun simctl --set "$setdir" "$@"; }
device=$(simctl create Bitsocial-M0 com.apple.CoreSimulator.SimDeviceType.iPhone-16 "${IOS_RUNTIME:-com.apple.CoreSimulator.SimRuntime.iOS-27-2}")
cleanup() {
  simctl shutdown "$device" || true
  simctl delete "$device"
}
trap cleanup EXIT
simctl boot "$device"
simctl bootstatus "$device"
export CARGO_TARGET_AARCH64_APPLE_IOS_SIM_RUNNER="xcrun simctl --set $setdir spawn $device"
cargo test --locked --release --target aarch64-apple-ios-sim --test exchange
node scripts/peer-smoke.mjs xcrun simctl --set "$setdir" spawn "$device" "$PWD/target/aarch64-apple-ios-sim/release/examples/peer"

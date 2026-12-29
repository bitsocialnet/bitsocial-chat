#!/usr/bin/env bash
# Full local M0 check. Mobile SDKs are optional and have separate runners.
set -euo pipefail
cd "$(dirname "$0")"
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked --example peer
./scripts/build-web.sh
cargo clippy --locked --target wasm32-unknown-unknown --lib -- -D warnings
node scripts/size.mjs
./scripts/prepare-seedit.sh
PLAYWRIGHT_SKIP_BROWSER_GC=1 node target/seedit/node_modules/playwright/cli.js install chromium --only-shell
node --test tests/seedit.test.mjs
node scripts/peer-smoke.mjs ./target/debug/examples/peer

#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/target/tools/bin:$PATH"
if [[ $(wasm-bindgen --version 2>/dev/null || true) != "wasm-bindgen 0.2.131" ]]; then
  cargo install wasm-bindgen-cli --version 0.2.131 --locked --root ./target/tools --bin wasm-bindgen
fi
cargo build --locked --target wasm32-unknown-unknown --lib --profile web
wasm-bindgen --target web --remove-name-section --remove-producers-section --out-dir pkg target/wasm32-unknown-unknown/web/bitsocial_chat_m0.wasm

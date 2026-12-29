#!/usr/bin/env bash
# Run after build-web.sh and prepare-seedit.sh. Only build pinned dependencies
# inside the disposable Seedit snapshot. Do not enable all install scripts.
set -euo pipefail
cd "$(dirname "$0")/../.."
node -e 'if (+process.versions.node.split(".")[0] < 24) throw Error("Use Node 24 LTS")'
ipfs version
(
  cd target/seedit/node_modules/better-sqlite3
  if ! node -e 'require(".")(":memory:").close()' 2>/dev/null; then
    prefix=$(dirname "$(dirname "$(command -v node)")")
    flags=()
    if [[ -f "$prefix/include/node/node.h" ]]; then flags+=(--nodedir="$prefix"); fi
    node ../node-gyp/bin/node-gyp.js rebuild --release -j 3 "${flags[@]}"
  fi
)
node -e 'require("./target/seedit/node_modules/esbuild").buildSync({
  entryPoints: ["target/seedit/node_modules/@pkcprotocol/pkc-js/dist/browser/signer/ipns-record.js"],
  bundle: true, platform: "browser", format: "esm", outfile: "pkg/anchor.mjs", logLevel: "error"
})'

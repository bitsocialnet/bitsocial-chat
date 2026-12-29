#!/usr/bin/env bash
# Build the pinned Seedit revision locally. The source checkout stays untouched.
set -euo pipefail
cd "$(dirname "$0")/.."
revision=947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b
source_repo=${SEEDIT_REPO:-../../../seedit}
dest=target/seedit
if [[ ! -e "$dest" ]]; then
  git -C "$source_repo" cat-file -e "$revision^{commit}"
  mkdir -p "$dest"
  git -C "$source_repo" archive "$revision" | tar -xf - -C "$dest"
  # Seedit's perf:load locates its browser session wrapper via git rev-parse.
  git -C "$dest" init -q
  echo "$revision" > "$dest/.m0-revision"
fi
[[ "$(cat "$dest/.m0-revision")" == "$revision" ]] || {
  echo "Expected a clean Seedit snapshot at $revision in $dest" >&2
  exit 1
}
cd "$dest"
YARN_ENABLE_SCRIPTS=false corepack yarn install --immutable --mode=skip-build
corepack yarn build
if [[ ${1:-} == --baseline ]]; then
  corepack yarn perf:startup-bytes
  corepack yarn perf:load --samples 5 --route home --profile off --network blocked --output ../baseline
  corepack yarn build:profile --outDir ../seedit-profile
  node ../../scripts/feed-baseline.mjs
fi

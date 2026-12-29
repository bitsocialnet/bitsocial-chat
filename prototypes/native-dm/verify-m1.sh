#!/usr/bin/env bash
# Build the pinned app and encryption core and exercise the two-host path.
set -euo pipefail
cd "$(dirname "$0")"
./verify.sh
./scripts/m1/prepare.sh
node scripts/size.mjs --mail
node --test --test-concurrency=1 tests/mailbox.test.mjs tests/devices.test.mjs tests/m1.test.mjs

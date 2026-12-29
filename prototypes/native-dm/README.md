# Native direct messages · M0 and M1

[M0 results](RESULTS.md) · [M1 results](M1.md) · [Threat model](THREATS.md) · [Interoperability draft](INTEROP.md) · [Roadmap](../../PLAN.md)

This is a local experiment with real Seedit signing identities and disposable text. It runs unmodified Seedit in separate browser profiles, authorizes fresh OpenMLS devices, exchanges an encrypted first message, closes both browsers, sends a reply and reopens them again. A third account gets the same public material and cannot decrypt the message.

M1 replaces the test pipe with two separately operated mailbox processes. The browser discovers the other installation from a real PKC profile and stores outgoing work across crashes. The [mailbox guide](mailbox/README.md) covers running one host.

**Use generated test accounts only.** There is no public service, production signing integration, recovery mechanism or DM interface. Never use a personal key or point the tests at an existing profile.

## Run the proof

From this directory, use Git, Bash, Node 24 with Corepack, Rust 1.95 with rustfmt and Clippy, and a local [Seedit checkout](https://github.com/bitsocialnet/seedit) containing [947dcb4](https://github.com/bitsocialnet/seedit/commit/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b). The default assumes Seedit and bitsocial-chat are siblings. Set `SEEDIT_REPO` to an absolute path for another location.

```sh
rustup target add wasm32-unknown-unknown
./verify.sh
```

The first run can download Rust crates, wasm-bindgen, Yarn packages and Chromium. It archives the pinned commit into `target/seedit`, builds with its immutable lockfile and uses its Playwright version. No checkout, account or browser data from Seedit is changed. The test serves static assets through Playwright, blocks external app requests and WebSockets, and removes its temporary browser profiles on exit. The project build outputs stay under ignored `target/` and `pkg/`. Package managers and Playwright can also use their normal download caches.

Expect seven Rust tests including the new M1 reordering regression, two M0 browser tests and a separate Seedit → native → Seedit pass. The tests check identity, history, tampering, replay, expiry, third-party access, account changes, storage failure and simultaneous sends. Only synthetic text is used. See [the original M0 run](RESULTS.md) for what the first six tests established.

## Run M1

In addition to the prerequisites above, install Kubo with `ipfs` on PATH, Python 3 and a C++ build toolchain for the pinned SQLite binding. This command includes the M0 checks.

```sh
./verify-m1.sh
```

The runner builds only the required native dependency in the archived app, then runs the service tests, Seedit device lifecycle and five-account exchange. The exchange uses temporary loopback ports for two mailboxes, an authenticated test RPC and a fresh offline Kubo repository without swarm peers. Only the test origins are allowed. The test deliberately stops both mailboxes and advances the fixture clocks. It never uses the system IPFS repository or changes the system clock.

After the initial build, rerun individual M1 suites or repeat the exchange in other engines.

```sh
node --test --test-concurrency=1 tests/mailbox.test.mjs tests/devices.test.mjs tests/m1.test.mjs
(
  export PLAYWRIGHT_BROWSERS_PATH="$PWD/target/playwright"
  node target/seedit/node_modules/playwright/cli.js install firefox webkit
  for browser in firefox webkit; do
    M1_BROWSER="$browser" node --test --test-concurrency=1 tests/devices.test.mjs tests/m1.test.mjs
  done
)
```

### Repeat individual M0 checks

```sh
cargo test --locked
./scripts/build-web.sh
node scripts/size.mjs
node --test tests/seedit.test.mjs
node scripts/peer-smoke.mjs ./target/debug/examples/peer
```

To test two different browser engines, run in a subshell so Chromium keeps its normal install path.

```sh
(
  export PLAYWRIGHT_BROWSERS_PATH="$PWD/target/playwright"
  node target/seedit/node_modules/playwright/cli.js install firefox webkit
  M0_BROWSER=firefox M0_PEER_BROWSER=webkit node --test tests/seedit.test.mjs
)
```

To repeat the baseline, run `./scripts/prepare-seedit.sh --baseline` with local Chrome available. The official home load runner uses Seedit's shared browser session wrapper. If its slot is busy, let the other workflow finish and rerun. Feed timings use the profiling build and Seedit's built-in fixtures. Chat is absent from both builds.

### Mobile checks on Apple silicon

Run after the web proof. Each runner starts its own temporary device, runs the same Rust integration tests there, then exchanges live encrypted packets with Chromium over a local pipe. The native peer retains the messaging key. A second real Seedit identity signs its public grant in the browser. The runners shut down and remove only the devices they created.

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
./scripts/ios-smoke.sh

rustup target add aarch64-linux-android
./scripts/android-smoke.sh
```

- iOS requires Xcode and an installed iPhone 16 simulator runtime. The default is iOS 27.2. Override `IOS_RUNTIME` with an installed simulator runtime identifier.
- Android requires a JDK, command-line tools, platform tools, emulator, API 35 Google APIs arm64 image and NDK 27.1.12297006. Set `JAVA_HOME`, `ANDROID_HOME` and `ANDROID_NDK_HOME` when needed. The runner checks ports 15037, 5582 and 5583 and verifies the new emulator's name before pushing anything.

## Implementation boundary

- [Authority](src/authority.rs) verifies an owner-signed MLS KeyPackage against the independently selected Ed25519 author address. A second device requires explicit reauthorization. The owner key stays outside the [Rust messaging core](src/lib.rs).
- [Browser client](web/client.mjs) loads [the WASM adapter](src/wasm.rs), serializes operations per author with Web Locks and commits the encrypted session and local history together in IndexedDB. A rejected operation discards its temporary provider.
- [Seedit test adapter](scripts/seedit.mjs) reads only the disposable account via the account editor and signs inside that browser. Production should use a scoped signing action in the active app. The test harness is trusted and can inspect the browser. A mailbox must never get that privilege.
- [Browser test](tests/seedit.test.mjs) copies only the packet between peers. [Native probe](examples/peer.rs) and [its driver](scripts/peer-smoke.mjs) also exchange public authorization data to provision the native device. There is no shared application database, installed host or network delivery.

M0 has one pair, one device each and a 24-hour authorization. M1 uses one active installation per owner with a separate 14-day grant and one session per contact. The [mail client](web/mail-client.mjs) and [host](mailbox/server.mjs) use a shared [wire validator](web/mail-protocol.mjs). Both are prototypes. Neither test establishes backup or recovery. [M2](../../PLAN.md#m2-seedit-web-alpha) owns the opt-in app integration.

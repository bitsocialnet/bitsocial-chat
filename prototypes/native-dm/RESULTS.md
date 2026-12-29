# M0 results · 29 December 2026, Europe/Rome

**Pass for the local encrypted exchange.** Keep OpenMLS for M1, load it separately from the feed and keep its storage adapter replaceable. The same implementation worked in WebAssembly and native arm64 executables. No custom cipher, key agreement or message ratchet was needed. This is a feasibility decision. Shipping private messages still requires a delivery service, device lifecycle, integration review and user testing.

[Run the checks](README.md) · [Threats and loss](THREATS.md) · [Provisional wire rules](INTEROP.md) · [Seedit integration points](../../research/pkc-js-surface.md#account-boundary-checked-in-m0)

## What ran

- **Code.** The M0 implementation beside this report, based on bitsocial-chat `f226f6b`. [Seedit 0.9.1 at 947dcb4](https://github.com/bitsocialnet/seedit/tree/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b), hooks 0.11.1 and pkc-js 0.0.198. Initial browser runs also passed on [e564985](https://github.com/bitsocialnet/seedit/tree/e564985ce65d623f677d8ecb8a8c19c235d1f9ae). The pinned app was built from a Git archive. The account, inbox, router, package and lockfile inputs matched the source revision byte for byte. No host revision applies. Public grants are handed to the test driver and packets travel in memory or over a local process pipe.
- **Toolchain.** Apple silicon, Rust 1.95.0, wasm-bindgen 0.2.131, Node 24.24.0, Yarn 4.17.1 and Seedit's Playwright 1.63.0-alpha-2026-08-31. The browser test uses the production app with new on-disk profiles. Only the populated-feed timing uses mock content.
- **Identity.** Each fresh Seedit installation generated a local Ed25519 signer. The adapter checked the active signer against its author and used Web Crypto inside that page to sign a dedicated device's public MLS KeyPackage. The chat library, test driver and native process never need the owner's private key. No personal accounts, Forge login, wallet signing, public content or network mailbox were used.
- **Test data.** Only generated authors and synthetic text. The first message and reply included random markers. The transport received a 1,490-byte JSON first packet and a 300-byte reply for these inputs. It saw the MLS Welcome and PrivateMessage frames, never device secrets or readable text. Message sizes and group metadata remain visible.

| Check | Observed outcome |
|---|---|
| Chromium 153.0.8010.12 ↔ Chromium | Both processes closed after receipt. The same authors and device grants returned from disk. Bob replied, both processes closed again, and both transcripts were identical after the second restart. |
| Firefox 155 ↔ WebKit 26.5 | Firefox sent, WebKit decrypted and replied. Both restored their state across the same two shutdowns. These are desktop browser engines. |
| Authentication | A third Seedit identity could not join using the public grant and copied first packet. Swapping the author, signature, device or KeyPackage failed. A genuine alternate device from the same owner did not match the MLS members. A correctly signed expired grant, a lower sequence and a same-sequence conflict were rejected. |
| Integrity and persistence | Altered Welcome, altered text ciphertext and replay were rejected. A valid retry after a broken first packet worked. A failed IndexedDB write released no packet. Two tabs sent at once and retained both messages. The snapshot had a non-extractable AES-GCM key, IV and ciphertext. |
| Account switch | Seedit's real key import form changed the active author. The old client refused access. The newly imported account inherited no device and could enroll independently. Tested on Chromium and Firefox. |
| Rust | Six integration tests include clock skew, crossed sends, restart, invalid packets, wrong author or credential, unsupported version, text size, future and expired grants, rollback, replay and rejection of an otherwise valid three-member MLS group. |
| Mobile | The native test and peer executables ran on the iPhone 16 simulator (iOS 27.2) and the Android API 35 arm64 emulator (NDK 27.1.12297006). Each received a Chromium packet, restored its state in memory and sent a decryptable reply. Two Seedit accounts authorized the endpoints in each run. The physical iOS binary was cross-compiled only. |

## Baseline and cost

These local measurements are for reproducibility. They do not predict peer latency or performance on another machine.

| Measurement | Result |
|---|---|
| Seedit production startup, `perf:startup-bytes` | HTML plus 87 assets, 2,144,670 bytes raw, 650.0 KiB gzip, under the 2,177,008-byte raw cap. |
| Home, Chrome 159.0.8154.113, 1280 × 900, five cold loads, no throttling, peers blocked | Median first contentful paint 56 ms. First app commit 130 ms (167, 130, 119, 120, 153). No live posts loaded. |
| Time to five rendered posts, separate local profiling build, Chromium, five fresh profiles per mode | Modern 627 ms (627, 635, 601, 599, 635). Classic 616 ms (633, 576, 545, 658, 616). Uses Seedit's seeded feed and selectors. |
| Standalone chat assets, `node scripts/size.mjs` | WASM 1,529,670 bytes raw and 485,767 gzip. Including generated glue and browser client, 1,543,137 bytes raw and 490,048 gzip (478.6 KiB). |
| Cold dynamic import through initialized WASM, including the local Playwright file route | Chromium median 22.3 ms (7 launches), Firefox 42.5 ms (4), WebKit 48 ms (3). Seedit was already loaded. Excludes real network delay, enrollment and storage. |

An earlier Rust build with debug names cost 656,563 bytes gzip. Full link-time optimization, one codegen unit, size optimization and stripping WASM name/producer sections cut that by about 25%. Loading even this smaller module eagerly would add roughly 74% of the current startup payload. Keep it off the public feed. No Seedit bundle changed in M0. The tested WASM file had SHA-256 `f8c150fc1a299899871b91d0b831e228070a87d9f8c257b013ef4284b92c1b65`.

## Library and release risks

- [OpenMLS 0.10.0](https://crates.io/crates/openmls/0.10.0) was published on 22 December 2026. Its [source revision](https://github.com/openmls/openmls/tree/b6ba93c45caede1161d2397e1d346b819ba53d1c) identifies Phoenix R&D and CE Labs as maintainers. The locked OpenMLS, RustCrypto provider, basic credential and memory storage crates are MIT licensed. Use the existing [MLS 1.0](https://www.rfc-editor.org/rfc/rfc9420.html) suite 0x0001. [Upstream](https://github.com/openmls/openmls#supported-platforms) lists WASM, Android and iOS as build-only CI targets. Keep local runtime checks.
- [SRLabs report, section 3](https://blog.openmls.tech/SRL-OpenMLS_security_assurance_assessment.pdf) covered the OpenMLS core, traits and basic credential. Crypto and storage providers, clients and delivery were outside that scope. The [maintainer's report](https://blog.phoenixrd.com/openmls-independent-security-audit/) predates 0.10.0. Neither the pinned release as a whole nor this integration has an independent audit here.
- `cargo audit` 0.23.0 against [RustSec 4884095](https://github.com/RustSec/advisory-db/tree/488409539a41dad06af92ce9b896740d80d25e19) reported no known vulnerability in the 177-entry lockfile and one maintenance warning, [RUSTSEC-2026-0173](https://rustsec.org/advisories/RUSTSEC-2026-0173.html). `proc-macro-error2` 2.0.1 appears through `hax-lib-macros` in the all-target graph. It was absent from the five concrete dependency trees (macOS, WASM, iOS device, iOS simulator and Android). Recheck on upgrades.
- The browser serializes the provider's memory store as a private snapshot, with a Web Lock and one encrypted IndexedDB write per operation. This copies the entire history and depends on a specific storage representation. Replace it with tested transactional storage before scale or upgrades. Same-origin code or a stolen working profile can access local history.
- Native interop uses a Rust executable and test pipe. There is no Swift, Kotlin or React Native binding, platform keystore, durable native database, app suspension test, push delivery, physical phone result or mobile latency measurement. Choose and test the bridge, storage and packaging before adopting this in the flagship.

## Failures and remaining work

A repeat Android exchange rejected a freshly signed grant. The emulator clock measured eight seconds behind the host. A regression test failed with that offset. New grants now set the signed start 30 seconds before creation and set expiry 86,400 seconds after that start. Verification still rejects future starts and expired grants. The Android retest passed with the emulator seven seconds behind. Larger clock differences can still prevent contact. Revisit skew policy before standardizing discovery.

The first archived Seedit load runner resolved its browser wrapper in the parent repository. The setup now creates an isolated Git root for the archive. A later run encountered an occupied browser slot and passed after the other workflow released it. The fixture's original network route also bypassed the local files, so the timing harness keeps its fixture setup and lets the isolated static route serve all assets. Android command-line tools warned about a newer SDK XML format. Both emulator creation and execution succeeded.

The first peer address and grant are provided independently by the test. An authentic but withheld newer grant can still be invisible on first contact. The test assumes preselected participants and a single conversation. It does not solve package replenishment, revocation, key rotation, consent, spam, expired sessions, backups, history transfer or offline queueing. The next test is a request across two independent hosts with the recipient offline. See [M1](../../PLAN.md#m1-offline-delivery).

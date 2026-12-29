# Native DM interoperability notes for a future BSIP

Working draft only. Do not assign a standard number, reserve public fields or build compatibility commitments around the M0 test framing.

## Required behavior for independent clients

1. **Identity and authorization.** Resolve the selected public author to a verified key address. A mutable name, wallet, delegated profile key or repost is insufficient. Verify the owner's domain-separated signature binding that address to the device credential and delivery policy. Require a separate grant per installation. Do not ask a service to sign as the owner.
2. **Discovery and versioning.** A public profile or independent directory can point to an owner-signed record. A production record must cover the schema and algorithm versions, author, active device set and key material, endpoints, sequence, validity and revocations. Specify exact signed bytes, size limits and mandatory fields. Reject unknown critical formats, incompatible suites, redirects to unsigned endpoints and downgrade to plaintext. Separate a missing route from a temporary lookup failure.
3. **Freshness.** Reject future or expired grants. Persist the highest accepted sequence per author. Reject rollback and same-sequence conflicts. A valid older grant served to a fresh client before expiry is still a risk. Choose a first-use freshness policy and revocation distribution before rollout. Specify authenticated, atomic reservation and replenishment of one-time MLS KeyPackages, including concurrent request handling.
4. **Consent.** Permit one bounded first request under recipient policy. Authenticate the sender and verify the exact participants locally. No second request or ongoing conversation until acceptance. Ignore and block privately. Define simultaneous first requests, unblock and abuse reports without implicit read receipts.
5. **Delivery.** Allow direct ciphertext submission without joining the recipient's host. Define authenticated fetch, bounded idempotent retry, deduplication after restart, expiry and acknowledgements after durable local storage. Distinguish locally pending, accepted by host, retrieved and failed. Keep routing hints and wake-ups separate from the durable queue.
6. **Device changes.** Separate account recovery, device admission, membership updates and history transfer. Authenticate grants and removals, advance the MLS epoch, prevent stale senders from re-adding removed devices and define what a returning device can recover. Require user approval for sharing history.
7. **Migration.** Sign a higher sequence naming replacement endpoints and a cutoff for the old route. Clients must detect rollback, re-resolve undelivered items and deduplicate through overlap. Preserve person and conversation identity across host changes. Define failure when the previous provider refuses access or the old device is gone.

### Missing integration contract

Minimal case: Alice resolves Bob's owner address B. A delegate D signed a profile containing mailbox M and key K. D can replace both. Alice needs an owner-signed object fetched by B that covers M and K, even when D controls publication. A valid profile signature by D cannot authorize that change. A second lookup must also distinguish a replay from a new owner grant.

M0 passes the expected address and record separately. M1 carried the signed record through an existing profile without a pkc-js change. No reviewed public API provides a complete private mailbox, device directory and freshness service. A production lookup needs verifiable fields or an explicit absent/unavailable result. Verification and last-seen sequence belong in the client. Never turn public profile replies into a private queue.

## M1 mailbox experiment

This local profile extension and HTTP protocol have no reserved status. Both ends run [the same validator](web/mail-protocol.mjs). No independent implementation has tested compatibility. Binary fields use unpadded base64url and timestamps use integer Unix seconds. Unknown record fields are rejected.

### Public discovery

Resolve the original key address with a verifying PKC reader. Check that the address and anchor match, the author is an owner and `suggested.uiType` is `author`. The prototype reads `suggested.bitsocialChat`, checks its owner signature and limits destinations to an explicit list. The record's `signature` signs the UTF-8 bytes of the following compact JSON array, using the listed field values in order. This avoids dependence on the profile publisher's object ordering.

```text
["bitsocial-chat/m1/route",1,author,origin,sequence,device,notBefore,expires,enabled]
```

`device` is a dedicated Ed25519 command verification key. The route has a positive u32 generation, a validity interval of at most 14 days and an enabled flag. Require an exact origin, HTTPS except for the test loopback address, and a valid current interval. Store the verified signature locally. Any change to a pinned binding stops delivery. A higher owner-signed generation can disable or replace the device on the host. A fresh client can still see an older unexpired binding.

Each one-use OpenMLS KeyPackage is signed separately by the owner. Use the six-line M0 format below with version 2, the domain `bitsocial-chat/m1/device/v2`, the route generation and a 14-day maximum lifetime. Reject mixed grant versions. Every conversation has distinct MLS material. The profile carries no per-conversation KeyPackage, request, permission, backup or message.

### Mailbox operations

`GET /m1/route/<author>` exposes only the active signed route. Every `POST /m1/<op>` uses an application/json proof containing `route`, `time`, `nonce`, `body` and `signature`. The device signs the following compact JSON tuple, encoded as UTF-8. The nonce is a fresh UUIDv4 per attempt. The body is a string containing the original compact JSON, preserved byte for byte on delivery retries.

```text
["bitsocial-chat/m1/action",destinationOrigin,op,route.signature,time,nonce,body]
```

The host verifies both signatures, a 30-second time window and nonce uniqueness. Stored proofs are checked again by the recipient against the original destination and operation, signed interval and message deadline. The original submit time can be older than 30 seconds. The host cannot create an authorized replacement with only its invitation token.

| Operation | Authority and effect |
|---|---|
| `enroll` | Owner route, matching device proof and operator invitation. Install public grants or disable with an empty list. A retry of the same route is idempotent. Reject older or conflicting generations. |
| `stock` | Current local device adds signed public grants. Never reissue a consumed package on retry. |
| `reserve` | External sender signs the UUID, recipient, recipient route signature and expiry. Commit the one-use reservation before replying. An exact retry returns the same grant. |
| `expect` | The sender's local device permits a reply from one pinned peer for this thread and pair of grants. An existing deposited request wins. If both sides have only reservations, the lexically smaller canonical author address sends first. The other draft is terminal and unsent. Acceptance remains explicit. |
| `put` | External sender signs `id`, `to`, `target`, `expires`, `kind`, `thread`, `grant`, `recipientKey` and `packet`. The first request's ID is the thread ID and includes a Welcome. Subsequent mail uses new IDs and the same thread, without a Welcome. Only authorized peers can send follow-ups. |
| `fetch`, `ack` | Current local device retrieves signed submissions. After durable decryption and deduplication, acknowledge by sender and ID. Keep the receipt hash until expiry. No read event goes to the sender. |
| `decide` | Current local device accepts, ignores, blocks or explicitly unblocks by peer and thread. A downloaded request occupies a slot until decided or expired. Unblocking permits a new request only. |

Use the [service limits](mailbox/README.md#operational-limits). The maximum HTTP submission is 24 KiB. Clients accept first text up to 1,024 UTF-8 bytes and later text up to 4,096 bytes. The host can bound only wire frames and envelope size. The M1 sender ratchet tolerates one reversed batch of 16 messages. There is no total ordering guarantee.

The outbox uses a stable UUIDv4 per message. A receipt is keyed by recipient, sender and ID, and checks a SHA-256 digest of the signed route signature and exact body string. A duplicate never creates another queued copy. Conflicting reuse fails. The application stores MLS advancement and immutable ciphertext together before sending. The host commits before responding. An ACK follows a separate recipient-side commit. See [the failure tests](M1.md).

## Disposable M0 fixture format

Only one conversation between two preselected installations is allowed. All binary JSON fields use unpadded base64url. Numbers are positive decimal integers. The exact owner-signed UTF-8 bytes are the following six lines joined by LF, without a trailing LF.

```text
bitsocial-chat/m0/device/v1
<author>
<sequence>
<notBefore>
<expires>
<keyPackage>
```

- The record fields are `version` (1), `author` (canonical inline Ed25519 peer ID), `sequence` (u32), `notBefore` and `expires` (Unix seconds), `keyPackage` (TLS-encoded MLS KeyPackage) and `signature` (owner Ed25519 signature). Require `notBefore <= local clock < expires`, with a signed interval of at most 86,400 seconds. Set `notBefore` to creation time minus 30 seconds for clock skew. That margin is inside the interval. Never extend expiry or accept a future start. The owner approves a package from the intended installation. The record carries no routable endpoint.
- Use [MLS 1.0](https://www.rfc-editor.org/rfc/rfc9420.html), suite 0x0001, with BasicCredential equal to the exact author address bytes. The device signature key must differ from the author key. Verify both signed packages and match both credentials and device keys against the group. Reject self-contact, unrelated members, stale grants and changes to a pinned binding. Stop for reauthorization on any newer record. No automatic changes of membership.
- A packet has `version` (1), optional `welcome` (TLS MLSMessage carrying Welcome with the ratchet tree) and `message` (TLS MLSMessage carrying a PrivateMessage). Both messages must be processed together on first receipt. Accept only authenticated UTF-8 application text of 1–4096 bytes from the other member. Reject missing or additional Welcomes. Publish no packet until the local send state is durable.
- The driver supplies records separately from packets. Only the initial join uses the recipient package. Neither peer may start another conversation with the same package. Tests assume prior consent, a local clock and an externally selected peer. No compatibility guarantee for storage snapshots, MLS library upgrades or the provisional framing. A future BSIP needs independent implementations and shared positive and negative vectors.

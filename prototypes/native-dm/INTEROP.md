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

M0 passes the expected address and record separately. It needs no pkc-js change. No reviewed public API provides a complete private mailbox, device directory and freshness service. Test carrying an opaque signed record through an existing profile or independent endpoint before requesting a protocol extension. A minimal required lookup would return the original signed bytes or an explicit absent/unavailable result. Verification and last-seen sequence belong in the client. Never turn public profile replies into a private queue.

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

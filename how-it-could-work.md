# How native DMs could work

The [decision](decisions/2026-12-28-native-dms.md) fixes the product goal and the [plan](PLAN.md) defines how to test it. [M1](prototypes/native-dm/M1.md) demonstrated the two-host path with OpenMLS on a private test network. The Seedit interface, live updates, recovery and migration below remain proposals. The [experiment’s wire format](prototypes/native-dm/INTEROP.md) and browser snapshot are provisional.

## A conversation across two hosts

Alice uses Seedit and keeps her mailbox on A. Bob uses a different provider B. Both have enabled DMs. The clients can sleep while the mailboxes remain available.

1. **Find Bob.** Alice selects **Message** on Bob's profile or public post. Her client verifies the author's key, then looks up a current, owner-signed record describing where Bob accepts messages and which messaging keys he authorizes.
2. **Ask once.** Alice's client saves a short request in the sealed local outbox. When online it reserves a one-use key from B, encrypts the request and saves the exact packet before transmission. It authorizes Bob's reply on A and submits the request to B. Alice needs permission to submit a request, never a full account on B.
3. **Wait offline.** If B accepts the request, it holds it until Bob fetches it or it expires. If B is unreachable, Alice's outbox retries when her app can run again. A message still on Alice's device cannot reach Bob while that device is offline.
4. **Decide privately.** Bob's client retrieves the request, verifies the sender and decrypts it locally. Bob can ignore, block or accept. Only acceptance permits an ongoing conversation. The sender gets no read receipt.
5. **Reply to Alice.** Bob's client submits his encrypted reply to A. Alice reads it through her own mailbox. Each client preserves its own sent and received history according to the agreed recovery policy.
6. **Keep talking.** While open, a client can listen for changes at its own mailbox. After a lost connection it fetches missed items. A live notification is only a hint. The durable delivery path must work without it.

The key difference from the [XMTP experiment](prototypes/xmtp-recipient-backend/) is where replies go. Sending to Bob should never force Alice to monitor B for the rest of the conversation. Test client-to-mailbox submission first and measure how much sender metadata it reveals. Whether to relay submissions through the sender's host remains [open](open-questions.md).

## Responsibilities

| Component | Responsibility |
|---|---|
| Shared Bitsocial Chat library | Resolve and verify identities, manage messaging sessions, handle consent, persist outgoing work, merge incoming events and support device changes. |
| React integration | Expose account-scoped state and actions to Seedit and the flagship. Close listeners and clear visible private state on account changes. |
| Client application | Render account, recipient, conversation, requests and recovery controls. Provide secure local storage appropriate to each platform. |
| Profile node | Make the owner's signed discovery record available. The host can withhold it. It cannot authorize itself as the user's device. |
| Standalone mailbox service | Accept bounded encrypted submissions, enforce quotas, store and expire ciphertext, authenticate retrieval and support migration. Forge, other providers and individuals can run the same service. |
| Existing pkc-js node | Supply public identity and profile data. Keep private delivery separate from public communities and their update schedule. |

Keep dependencies optional for clients that only read public content. [The M1 profile test](research/pkc-js-surface.md#profiles-are-public) used the existing pkc-js release. Before standardizing a discovery record, address fresh lookups, independent implementations and owners without profiles.

## Identity and authorization

- Identify people by the verified Bitsocial author key. A name can change hands, a profile host can change metadata and a wallet can be replaced. None of those events should silently redirect private messages.
- Use dedicated messaging keys and a separate authorization for each installation. The public account key establishes ownership. The private account key stays under the user's control. Do not copy its raw bytes into a wallet or chat SDK.
- Treat author sign-in, permission to join encrypted conversations and access to old history as three separate operations. Sharing an account across apps should not silently grant every app the full archive.
- Make the mailbox record versioned, revocable and verifiable by the sender. Resolve how clients detect stale or conflicting records, especially on first use. Never trust a profile title, avatar or a field signed only by a hosting delegate.
- If the recipient has no verified route, show that DMs are unavailable. Distinguish a missing route from a transient failure. Never infer a route from a tipping address or reveal the person behind a pseudonymous post.

## What the mailbox can learn

The service needs enough information to route, limit and expire submissions. Even with end-to-end encryption, operators may observe addresses, connection times, sizes and access patterns. A malicious operator can delay or discard messages. Direct submission can reveal the sender's IP address to an unfamiliar host. Document these limits before inviting testers.

Do not publish encrypted messages, contact lists, device secrets, block lists or backups in a community, on IPFS or on a public pubsub topic. Keep the public discovery record minimal. Require explicit selection and preview before sharing any message with a provider for abuse handling. That report has a different audience from the conversation.

Continue with OpenMLS for the two-host test and revisit it if mobile integration, storage or review uncovers a blocker. [MLS architecture](https://datatracker.ietf.org/doc/html/rfc9750/) is a starting point for evaluating which responsibilities stay with the application. An audit of a library does not cover our authorization, storage or recovery flows.

## Reliability and exit

A mailbox is temporary delivery storage. Treat local history, a user's optional encrypted backup and pending deliveries as different data with different lifetimes.

| Event | Required behavior |
|---|---|
| The acknowledgement is lost | Retry without displaying the same message twice or advancing the encryption session twice. |
| Two tabs send or reconnect together | Serialize changes to shared session state and recover pending work after a crash. |
| One device reads first | Preserve the ability of other authorized devices to catch up within the stated limits. |
| A phone is lost | Revoke it, update conversation membership and explain which previously received data cannot be withdrawn. |
| Bob moves from B to C | Authorize C, transfer recoverable state, update discovery, refresh stale routes and demonstrate a new reply with B shut down. |
| B disappears without warning | Restore from a surviving device or backup where possible. Identify any undelivered or unbacked-up content lost with B. Preserve the ability to receive new messages. |

## Optional backup delivery

The [Freenet and River comparison](research/existing-networks.md#freenet-and-river) suggests a useful distinction. A new request may need an online service to decide whether it passes the recipient's current spam checks. An accepted sender may already have permission to deliver. This does not require peers to repeat the private spam check on every message.

After proving the single-mailbox path, test a second host explicitly chosen by Bob. With B offline, try to deliver one encrypted message from an accepted contact to the backup. A stranger without permission must still wait. Reconnect B and confirm that Bob sees one message. Repeat after a block, permission expiry, a device revocation and migration away from B.

A disconnected host cannot learn about a new block instantly. Measure the possible delay, metadata exposure and extra storage. Distinguish accepting ciphertext from displaying it to Bob. If the permission is stale or the risk is unacceptable, keep the message in Alice's outbox. Backup delivery is an experiment, outside the alpha requirements.

## Other kinds of chat

Public live rooms could use signed messages on a community or post topic. They still need spam control, moderation, a history policy and support for clients without direct pubsub access. [Instant replies](https://github.com/pkcprotocol/pkc-js/issues/24) may cover some of the same needs. Neither is required for DMs.

A personal DM to a moderator is possible within one-to-one messaging. A shared moderator inbox or private community reporting flow requires explicit rules for team access, turnover and historical messages. Groups, media and calls also need separate decisions.

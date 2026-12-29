# Native DM implementation plan

**29 December 2026 · M0 and M1 passed locally.** [Decision](decisions/2026-12-28-native-dms.md) · [Proposed design](how-it-could-work.md) · [Unresolved choices](open-questions.md)

**Next task · [M2](#m2-seedit-web-alpha).** Connect the [tested mailbox client](prototypes/native-dm/web/mail-client.mjs) to an opt-in Seedit inbox for disposable accounts. Replace the test editor adapter with a scoped signing action. Keep public reply notifications independent and show the difference between a local draft, a queued send, a host receipt and an expired send.

## Roadmap

The working assumption is one maintainer using AI assistance alongside other Bitsocial work. Estimates are **cumulative from kickoff**. The original targets assumed a January 2027 start. M0 and M1 ran on 29 December 2026. Revisit the remaining estimates at the six-week checkpoint using actual delivery results.

| Milestone | Main priority | Alongside other work | Working target |
|---|---:|---:|---|
| [M0 · Encrypted exchange](#m0-encrypted-exchange) | 3–7 days | 1–2 weeks | Passed 29 Dec 2026 |
| [M1 · Offline delivery](#m1-offline-delivery) | 2–3 weeks | 4–6 weeks | Passed locally 29 Dec 2026 |
| [M2 · Seedit web alpha](#m2-seedit-web-alpha) | 4–6 weeks | 2–3 months | March |
| [M3 · Devices and migration](#m3-devices-and-migration) | 2–3 months | 4–6 months | June |
| [M4 · Cross-platform beta](#m4-cross-platform-beta) | 4–6 months | 7–10 months | September readiness review, Q4 rollout if ready |
| [M5 · Production hardening](#m5-production-hardening) | 9–12 months | 12–18 months | 2028 alongside other work |

The short prototype estimate reflects the [November browser experiment](prototypes/xmtp-recipient-backend/) and the [flagship mobile trial](https://github.com/bitsocialnet/bitsocial-app/blob/8e03a94933f95a4bbd56d82effd0ebfa614f2f9e/docs/research/spike-results.md). Neither tested native encrypted delivery. The biggest schedule risks are mobile library support, device recovery, host migration and independent review. There is no measured speedup for a particular AI model behind these estimates.

Aim to include DMs in the flagship's Q4 public beta if ready. The [flagship build plan](https://github.com/bitsocialnet/bitsocial-app/blob/8e03a94933f95a4bbd56d82effd0ebfa614f2f9e/PLAN.md#8-milestones) lists DMs under later work. Coordinate adoption separately. Keep the flagship launch independent of this schedule.

For each milestone, record the client and host revisions, platforms, test conditions, failures and remaining limits here. Use synthetic data in public evidence. Check off work only when the corresponding behavior has been demonstrated.

## M0 Encrypted exchange

**Question.** Can we use the same maintained encryption implementation from Seedit and the planned mobile clients without a second user account?

- [x] Trace Seedit sign-in, local accounts, profile verification, account switching and both inbox views. Start from the [integration notes](research/pkc-js-surface.md). Capture baseline feed load and bundle size before adding chat.
- [x] Write the [threat model](prototypes/native-dm/THREATS.md). Cover a dishonest profile delegate, a curious or unavailable mailbox, an abusive sender, a stolen device, an untrusted app and exposed account keys. State what metadata each party sees and what cannot be recovered.
- [x] Evaluate [OpenMLS](https://github.com/openmls/openmls) first. Check maintenance, audit scope, license, browser storage, mobile bindings, cold start and download cost. Prove a working path on web and test a minimal mobile build early. Compare another maintained implementation if a requirement fails. Do not design new cryptography.
- [x] Draft the [interoperability rules](prototypes/native-dm/INTEROP.md) for a future BSIP before relying on new wire formats. Cover owner authorization, versioning, discovery, expiry, consent, delivery, device changes and migration. Identify any missing pkc-js capability with a minimal example.
- [x] In two isolated browser sessions, create dedicated messaging keys and verify their authorization against the two authors. Exchange synthetic text through a disposable transport. Reload, resume and reply.

**Pass when** both people can read the exchange after restart, the transport cannot read the text, and swapped authorizations, altered messages and stale key records are rejected. Record which mobile assumptions remain untested. Stop and reassess the library if it requires a custom cryptographic construction.

**[Local result and reproduction](prototypes/native-dm/RESULTS.md) · 29 December 2026.** The same Seedit identities exchanged an MLS first message and a reply across two complete browser restarts. A third author could not decrypt it. Tampering, grant substitution, expiry, sequence rollback and replay failed closed. The Rust peer exchanged packets with the browser on the iOS simulator and Android emulator. Keep OpenMLS for M1, loaded on demand. No shipping app, mailbox host, React Native bridge or physical phone was involved. A compromised client, first-contact freshness and secure recovery remain open.

## M1 Offline delivery

**Question.** Can Alice on host A reach Bob on host B without joining B or relying on Forge?

- [x] Define a small mailbox service beside the profile node. Provide owner-authorized device management, public delivery information, bounded request submission, authenticated retrieval, acknowledgements and expiry. Document the minimum a self-hoster needs.
- [x] Run two installations with separate storage and credentials. Resolve the owner's signed mailbox information from a real test profile. Keep message bodies, requests, private relationships and backups off public feeds and IPFS.
- [x] Persist outgoing work across restarts. Distinguish queued locally, accepted by a mailbox, retryable failure and terminal failure. Use stable message identifiers and duplicate suppression. A mailbox acknowledgement does not mean someone read a message.
- [x] Enforce one pending request per sender and recipient, plus limits that still work when senders create new identities. Separate request capacity from accepted mail. Fill the request queue and verify that an accepted contact can still deliver and existing mail survives. Test accept, ignore, block, oversized messages and expiry.
- [x] Run failures deliberately. Close Bob's app, lose the acknowledgement after storage, restart both hosts, retry from two tabs and restore connectivity. Separately take B offline for a simulated three days and test recovery within and beyond the retention policy.

**Pass when** Bob returns to one request, accepts it and replies through Alice's mailbox. Retrying the same send and reordering delivery create no duplicates. Neither user needs a local account at the other's host. A mailbox outage leaves ordinary Seedit reading and posting usable.

**[Local result and reproduction](prototypes/native-dm/M1.md) · 29 December 2026.** Five fresh Seedit accounts used delegated profiles on an isolated PKC network. Two processes kept separate credentials and SQLite files. The request and reply, crossed first requests, full queues, a reversed 16-message batch, host crashes, concurrent tabs, retention and ordinary public posting all passed. [Self-hosting instructions](prototypes/native-dm/mailbox/README.md) cover the test service. Internet operation, secure recovery, multi-device sessions and a user-facing inbox remain untested.

**Six-week review.** Demonstrate the furthest working flow, list the observed blockers and re-estimate the rest. Keep the no-hire plan unless a specific gap warrants specialist help.

## M2 Seedit web alpha

**Question.** Will someone who meets another author in a public discussion use private first contact?

- [ ] Offer an opt-in inbox for test accounts. Explain who hosts it and what is lost if local storage is cleared. Start with one authorized installation per participant. Warn testers about the recovery limits before enabling the alpha.
- [ ] Add **Message** to an eligible author's profile and post menu. Check the original signer, the current mailbox authorization and local blocks. Treat missing, temporarily unavailable and invalid records separately. Never resolve a pseudonymous post to a private identity.
- [ ] Add **Messages** and **Requests** to the existing inbox in modern and classic Seedit. Share the underlying state. Preserve public reply tabs, links and unread counts. Make private composition unambiguous and never fall back to a public reply.
- [ ] Support plain text, accept, ignore, block, explicit unblock, retry and an explanation of failed or expired delivery. Keep drafts and unread state scoped to the account. Avoid automatic previews and external loads from unsolicited messages.
- [ ] Lazy-load the chat package. Check route changes, duplicate tabs, logout, switching accounts mid-send, browser data deletion, storage pressure and offline startup in Chromium, Firefox and Safari. Verify that diagnostics, analytics, URLs and error reports omit private content and contacts.
- [ ] With consenting testers, evaluate successful first replies, missed requests, unwanted contacts, repeat conversations and support burden. Compare startup cost with M0. Use opt-in feedback or aggregate measurements without collecting message text or a relationship graph.

**Pass when** two testers can start from a real Seedit discussion and complete the offline request and reply flow in opposite interfaces, with no public trace of the exchange. Blocking stops further unwanted contact under the documented policy. Signing out leaves no previous account's inbox visible.

## M3 Devices and migration

**Question.** Does the same person keep a usable conversation after changing apps, losing a device or moving providers?

- [ ] Add explicit authorization for a second installation. Show connected devices and support revocation. Test simultaneous sends, duplicate events, consent changes while offline and an old device reconnecting after revocation.
- [ ] Specify and test encrypted history transfer, backup and recovery. Separate possession of an account key from permission to read old messages. Explain what happens with no surviving device or backup. Verify both restored history and the ability to exchange new messages.
- [ ] Move Bob from B to an independently operated C. Preserve supported history, pending requests and blocks. Prove how senders refresh a stale address, how pending sends recover and how old routes expire. Repeat with B permanently unavailable and document the losses.
- [ ] Replay old mailbox data in different orders after deletion, expiry and blocking. Verify that discarded messages stay discarded and that leaving a community or losing posting rights does not destroy an independent private conversation.
- [ ] Open the same authorized identity in a second client with separate local storage. Use the flagship as soon as its account and profile flows are ready. A test client can exercise the protocol earlier but cannot establish flagship support.

**Pass when** Alice starts in Seedit, Bob answers from another authorized client, switches hosts and replies again in the existing thread with the old host shut down. A revoked device cannot read subsequent messages once revocation takes effect. A restored stale backup cannot silently undo a block or reactivate a device.

**Optional experiment.** Once normal delivery and migration work, compare [backup delivery for accepted contacts](how-it-could-work.md#optional-backup-delivery) with keeping messages in the local outbox. No milestone depends on a second mailbox.

## M4 Cross-platform beta

- [ ] Integrate the shared library into the Bitsocial flagship on web, iOS and Android. Use Seedit as the other endpoint. Verify the same contact, request state and supported history in both directions. Keep application-specific navigation outside the shared library.
- [ ] Test real phones on Wi-Fi and cellular, background suspension, process termination and foreground catch-up. Add optional notifications with minimal payloads. Delivery and recovery must work with push disabled.
- [ ] Test a self-hosted mailbox from published instructions, including an upgrade and restore. Measure send-to-display time, catch-up time, data and battery use, idle cost, storage per active inbox and behavior under abusive traffic.
- [ ] Complete an independent security review of the protocol and integrations before broad rollout. Resolve material findings and repeat the failing scenarios. Review retention, user-selected abuse reports and operator responsibilities before offering public hosting.
- [ ] Release gradually with per-client opt-in and a rollback plan. Test disabling new enrollment and sends while preserving access to existing history and export.

**Pass when** the Seedit-to-flagship journey works in both directions on physical devices across independent hosts, with verified recovery and clear privacy limits. If it fails, keep DMs in testing and let the flagship ship separately.

## M5 Production hardening

- [ ] Publish interoperable examples, test vectors and a compatibility suite for another client or operator. Test version mismatches, rolling upgrades, data migrations and downgrade handling.
- [ ] Repeat outage, recovery, migration and abuse drills under sustained load. Publish observed limits and the operator procedures for incidents, retention, backup and shutdown.
- [ ] Revisit demand, operating costs and support work. Decide separately whether to add shared moderator inboxes, private reports to communities, groups or richer chat.

**Pass when** another operator can reproduce the migration and recovery tests independently and remaining limitations are documented. A date or a working demo alone is insufficient.

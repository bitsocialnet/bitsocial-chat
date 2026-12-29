# Open questions for native DMs

The [decision](decisions/2026-12-28-native-dms.md) settles the direction, first client and staffing. The questions below are ordered by the [milestone](PLAN.md) that needs an answer. Record the evidence and resolution alongside that milestone. Put interoperable rules in a BSIP once they are ready for review.

## After M0 · Identity and encryption

[The local exchange passed](prototypes/native-dm/RESULTS.md). Continue with OpenMLS for M1. Fresh and imported Seedit accounts authorized dedicated keys. Local history survived restarts, and a valid second device could not silently take over an existing session.

- **Discovery.** Where can an owner publish a record under a delegated profile or without a profile? How do we detect a withheld revocation on first contact? Test a repointed name, a dishonest delegate, conflicting routes and an offline host. Define one-time KeyPackage reservation under contention.
- **Messaging keys.** Which maintained bridge and durable provider can support React Native, concurrent devices and rollback protection? Measure low-end phones and test membership changes, app suspension and store upgrades. Keep the browser dependency off the feed startup path.
- **Account authority.** How can the owner authorize or refuse a new installation after restoration? What happens on account-key compromise? Test wallet-less and legacy accounts and confirm that changing wallets leaves the inbox intact.
- **Compatibility.** Turn the [draft rules](prototypes/native-dm/INTEROP.md) into independently verifiable fixtures. Confirm what discovery needs from pkc-js before proposing an API. Both M0 endpoints use the same Rust implementation.

## M1 · Delivery and abuse

- **Submission.** Can a sender write directly to an unfamiliar mailbox safely from a browser? Compare direct submission with a relay for address exposure, endpoint safety, availability and cost. Neither design should require foreign inbox registration.
- **Requests.** How does the mailbox enforce one pending request and require consent for follow-ups without publishing the contact graph? Compare challenges, recipient-issued permissions and limits per mailbox. Test fresh identities, simultaneous requests in both directions, ignore, block and explicit unblock.
- **Retention.** Set and publish limits for request size, ciphertext per user, unread lifetime, retry deadlines and discarded items. Who can delete which copies? What remains after expiry or a block? Test multiple devices with one offline past the limit.
- **Retries.** How are duplicates recognized after a restart or host change? What happens if an acknowledgement is lost, a session update arrives out of order or the local outbox fills? Test each failure before calling a message sent.

## M2 · Seedit

- **Safety controls.** Should blocking an author in Seedit also block DMs? Should a DM block hide public posts? Define the scope in the interface and test it across account switches and clients.
- **Browser storage.** What protection is available on shared devices? What gets erased on logout, cleared site data or account deletion? Test private browsing and disabled storage. Keep drafts, keys and plaintext out of diagnostics.
- **Demand.** Can testers make contact without publishing a handle? Do they receive replies and return to the inbox? Is the request flow usable during spam? Collect evidence without tracking who talks to whom.

## M3 · Recovery and portability

- **Linking.** How does a newly authorized app obtain past messages and current conversation membership? What is recoverable from a paired device, from a backup, or from the account key alone?
- **Revocation.** When does removal take effect on an offline sender? How do we prevent a stale device or restored backup from reinstating revoked access or undoing a block?
- **Moving hosts.** What is portable if the old host cooperates, refuses access or disappears? How do clients handle messages in flight, reject stale routing and verify the replacement? Require both a readable history and a successful new exchange in the planned migration test.
- **Backup delivery.** Could a recipient authorize a second mailbox for accepted contacts without giving it the contact list? How long could a stale permission outlive a block? Compare the [proposed outage test](how-it-could-work.md#optional-backup-delivery) with simply waiting for the primary.

## M4 and later · Operating the service

- What can a push provider learn? Can a user suppress previews and disable push while retaining reliable catch-up?
- What evidence can a recipient choose to report? Who receives it, how long is it kept and what must a hosting provider review before launch?
- What does an idle mailbox cost compared with an active one or one under attack? What limits keep self-hosting practical?
- What findings would delay public use, require independent expertise or justify narrowing scope? Revisit after the first six weeks and before expanding access.
- If communities need shared modmail, who can read old reports after a moderator joins or leaves? Evaluate public rooms and groups separately from this roadmap.

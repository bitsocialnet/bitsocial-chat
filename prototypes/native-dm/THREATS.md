# Native DM prototype threat model

This is a local feasibility test. Use throwaway accounts and synthetic messages. Both clients, their builds, their clocks and the first out-of-band choice of author addresses are trusted. A test driver can control both browsers, like a debugger. The M0 disposable transport gets only the serialized MLS packets. [M1](M1.md) adds signed delivery metadata and persistent hosts.

## What changed with M1

- The public profile binds an owner to a mailbox origin, an installation verification key and validity information. The sender checks the owner signature, pins the route and restricts destinations. A fresh client can still miss a withheld replacement. Publishing a mailbox route reveals participation.
- The recipient's host learns the sender, recipient, time, size, IP address, thread, grants and whether a contact is pending, accepted, ignored or blocked. The sender's host learns the intended peer when authorizing replies. A hostile operator can lie about storage, withhold packets or keep copies. Direct submission exposes the sender to that operator. An acknowledgement tells the host the client saved a message. The sender receives no read notification.
- [Separate budgets](mailbox/README.md#operational-limits) protect contact mail from a full request queue. They cannot stop a sustained flood, a malicious accepted contact filling the contact queue or an attacker consuming one-use packages. Hosting secrets authorize registrations. The owner and device signatures are independently required.
- The local sealed snapshot now also holds the outbox, contacts, pending decisions and deduplication state. The non-extractable command signing key and wrapping key are in the same browser origin. A script running there can use both. Site-data loss, rollback, profile compromise and an untrusted build remain out of scope.
- Replacing or disabling the installation at the original host stops retrieval with its old key. Clients must also see an updated public route. No service can revoke copies a recipient already possesses. An offline peer may have stale information. One session on one installation per person is the limit.

## M0 assumptions and remaining risks

| Party | Exposure and failure | Boundary and remaining work |
|---|---|---|
| Profile delegate or directory | Public author, device credential, validity, sequence and lookups. Can suppress records, replay an old view, change a name or offer its own key. | Check the selected author's signature, the MLS credential and the exact device in the group. Pin the verified record. Expiry and pins cannot detect every withheld update on first use. M0 injects known addresses and records. There is no live directory. |
| Curious or unavailable mailbox | Size, timing, delivery route, retries and potentially sender IP, recipient, contact graph, MLS group identifier and epoch. May correlate KeyPackage references, block, delay, reorder, duplicate or alter packets. | Reject invalid or repeated messages before committing state. Keep plaintext and keys off the transport. No anonymity, availability, deletion or offline-delivery guarantee. M1 must bound retries, retention and storage. |
| Abusive sender or recipient | Can send unwanted valid content, save it after deletion or forward it. A member can try to introduce extra devices. | Accept exactly two authorized device keys and only text. M0 participants are preselected. Request limits, block, consent, reporting, group changes and simultaneous first contacts still need design and tests. |
| Stolen device | A live session can expose history, keys and the ability to impersonate the user. Local storage leaks the author and record size. | Seal the chat state and transcript using a non-extractable browser key. That key is stored beside the ciphertext. This helps against a stray snapshot copy, not browser-profile compromise, an unlocked device or restoring an older whole database. Device revocation and secure storage remain open. |
| Untrusted app, script or extension | Same-origin code can use the wrapping key, read rendered messages, impersonate the user or ask to sign the wrong record. | Do not put the author's secret into MLS, host requests, telemetry, browser test output or chat backups. Trust the signer and client for this experiment. A production integration needs explicit approval, account-change isolation, dependency review and logout cleanup. |
| Exposed author key or compromised recovery service | Can sign a new binding, impersonate the author and redirect future contacts. | Pin an existing peer. A changed record stops the experiment. No claim of protection for new contacts after owner compromise. Key recovery alone cannot reconstruct an old MLS state or transcript. |

## M0 loss and recovery

The authenticated device snapshot and transcript are local. Failed verification must leave the previous snapshot readable. Closing a tab should preserve both. Clearing site data, losing the wrapping key or losing the only device destroys local access. A user with the same author key on a new installation cannot silently join a session. A sender crash after a local save can still lose delivery. There is no backup, outbox retry or mailbox in M0.

The prototype keeps readable local history for restart testing. It performs no periodic MLS key updates and makes no product-level promise of forward secrecy, post-compromise recovery, secure erasure or protection from malicious browser code. Never publish packets, contact lists, keys, private messages or test account data to a community.

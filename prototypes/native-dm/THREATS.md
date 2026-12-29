# M0 threat model

This is a local feasibility test. Use throwaway accounts and synthetic messages. Both clients, their builds, their clocks and the first out-of-band choice of author addresses are trusted. A test driver can control both browsers, like a debugger. The disposable **transport** gets only the serialized MLS packets. These are different trust boundaries.

## What each party can see or change

| Party | Exposure and failure | Boundary and remaining work |
|---|---|---|
| Profile delegate or directory | Public author, device credential, validity, sequence and lookups. Can suppress records, replay an old view, change a name or offer its own key. | Check the selected author's signature, the MLS credential and the exact device in the group. Pin the verified record. Expiry and pins cannot detect every withheld update on first use. M0 injects known addresses and records. There is no live directory. |
| Curious or unavailable mailbox | Size, timing, delivery route, retries and potentially sender IP, recipient, contact graph, MLS group identifier and epoch. May correlate KeyPackage references, block, delay, reorder, duplicate or alter packets. | Reject invalid or repeated messages before committing state. Keep plaintext and keys off the transport. No anonymity, availability, deletion or offline-delivery guarantee. M1 must bound retries, retention and storage. |
| Abusive sender or recipient | Can send unwanted valid content, save it after deletion or forward it. A member can try to introduce extra devices. | Accept exactly two authorized device keys and only text. M0 participants are preselected. Request limits, block, consent, reporting, group changes and simultaneous first contacts still need design and tests. |
| Stolen device | A live session can expose history, keys and the ability to impersonate the user. Local storage leaks the author and record size. | Seal the chat state and transcript using a non-extractable browser key. That key is stored beside the ciphertext. This helps against a stray snapshot copy, not browser-profile compromise, an unlocked device or restoring an older whole database. Device revocation and secure storage remain open. |
| Untrusted app, script or extension | Same-origin code can use the wrapping key, read rendered messages, impersonate the user or ask to sign the wrong record. | Do not put the author's secret into MLS, host requests, telemetry, browser test output or chat backups. Trust the signer and client for this experiment. A production integration needs explicit approval, account-change isolation, dependency review and logout cleanup. |
| Exposed author key or compromised recovery service | Can sign a new binding, impersonate the author and redirect future contacts. | Pin an existing peer. A changed record stops the experiment. No claim of protection for new contacts after owner compromise. Key recovery alone cannot reconstruct an old MLS state or transcript. |

## Loss and recovery

The authenticated device snapshot and transcript are local. Failed verification must leave the previous snapshot readable. Closing a tab should preserve both. Clearing site data, losing the wrapping key or losing the only device destroys local access. A user with the same author key on a new installation cannot silently join a session. A sender crash after a local save can still lose delivery. There is no backup, outbox retry or mailbox in M0.

The prototype keeps readable local history for restart testing. It performs no periodic MLS key updates and makes no product-level promise of forward secrecy, post-compromise recovery, secure erasure or protection from malicious browser code. Never publish packets, contact lists, keys, private messages or test account data to a community.

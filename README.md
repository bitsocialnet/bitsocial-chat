# Bitsocial Chat

**Build native, end-to-end encrypted direct messages for Bitsocial, starting with Seedit web.** A person you meet in a Seedit thread should be able to reply from the Bitsocial flagship app. You should both keep the conversation if either of you changes apps or moves to a different mailbox provider.

**29 December 2026 · [M1 passed locally](prototypes/native-dm/M1.md).** Two Seedit authors on separate mailbox hosts exchanged an encrypted request and reply without joining each other's host. The request survived a lost response, two host restarts and competing retries. A simulated three-day outage left public posting usable. [Run the prototype](prototypes/native-dm/#run-m1) or [run one host](prototypes/native-dm/mailbox/). The [Seedit web alpha](PLAN.md#m2-seedit-web-alpha) comes next. No DM interface is enabled in Seedit.

## What we are building

- **One inbox per Bitsocial identity.** Message a verified author from a profile or public post. Use the same identity in another authorized client to continue the conversation. Separate accounts stay separate.
- **Private first contact.** A stranger can send one short text request. Accept, ignore or block it without making a public reply or sharing another contact handle.
- **Delivery while offline.** The recipient's chosen mailbox holds encrypted messages for a limited time. The app catches up when it reconnects and shows new messages promptly while open.
- **Choice of host.** Forge is the intended default. A competing provider or a self-hosted mailbox must also work. Neither participant should have to join the other's service to exchange messages.

Native means that Bitsocial defines how apps find an inbox, contact it, authorize devices and move between hosts. The prototype uses OpenMLS. The plan skips an interim XMTP or Matrix integration.

## What comes first

1. Keep the [encrypted exchange](prototypes/native-dm/RESULTS.md) and [offline delivery](prototypes/native-dm/M1.md) checks passing.
2. Run an opt-in Seedit web alpha in both interfaces. Keep existing reply notifications intact.
3. Prove history recovery, device revocation and host migration. Continue the same thread in the Bitsocial flagship on web and mobile.
4. Review the security and operating costs before wider release.

Public live chat, groups, shared moderator inboxes, attachments, presence, typing indicators, read receipts, disappearing messages and calls are deferred. Public chat and faster public replies can progress independently.

## Project guide

| Document | What to use it for |
|---|---|
| [Native prototype](prototypes/native-dm/) | Run the checks and review the [delivery results](prototypes/native-dm/M1.md), [threat model](prototypes/native-dm/THREATS.md) and [draft interoperability rules](prototypes/native-dm/INTEROP.md). |
| [Implementation plan and milestones](PLAN.md) | Start here for the next task, delivery estimates and tests for each milestone. |
| [Decision of 28 December 2026](decisions/2026-12-28-native-dms.md) | Why native DMs come first, why Seedit, and why we are starting without a dedicated hire. |
| [How delivery could work](how-it-could-work.md) | Proposed responsibilities, message flow, privacy limits and provider changes. |
| [Open questions](open-questions.md) | Choices that still need experiments or a specification. |
| [Bitsocial integration research](research/pkc-js-surface.md) | What profiles, account sync, Seedit and pkc-js can already do. |
| [Existing networks](research/existing-networks.md) | XMTP, Matrix, Nostr and other approaches we considered, including the [historical XMTP prototype](prototypes/xmtp-recipient-backend/). |

Contributions that would help now include evidence on browser and mobile encryption libraries, offline delivery failures, recovery and abuse prevention. Please identify the platform, versions and test conditions and use disposable accounts.

## License

[GPL-3.0](LICENSE)

# Build native DMs first

**Accepted on 28 December 2026** · [Implementation plan](../PLAN.md) · [Design questions](../open-questions.md)

## Decision

Start with one-to-one, end-to-end encrypted text messages in Seedit web. Build an open client library and a separately runnable mailbox service in the Bitsocial ecosystem. Support independent operators from the first delivery test. Reuse an established encryption library. Skip a temporary integration with another messaging network.

The Bitsocial flagship is the second client. Its users should be able to reply to a Seedit message, open the same thread on another authorized device and keep their contacts when changing providers. A user who opts out of chat must still be able to read and publish on Bitsocial.

This supersedes the earlier public-chat-first sequence and the proposal to ship XMTP as a bridge. It sets direction for this repository. It does not change another project's release requirements or settle the wire format.

## Why this is worth doing

People already meet through posts, replies and communities. Asking them to publish a phone number or handle, agree on another app and find each other again loses some of those conversations. Even a short private exchange that later moves elsewhere can solve that first-contact problem.

A shared identity gives independent apps a way to reach the same people. A shared inbox also requires common rules for consent, authorized devices, history and changing providers. Otherwise switching apps starts another disconnected conversation. We want to see whether people actually use that continuity before expanding into a general messenger.

Seedit already has profiles, public discussions and an inbox. It gives us somewhere to test this before the flagship is ready. A working implementation in two clients and across two providers will be stronger evidence of interoperability than a new standalone chat app.

## How we got here

- **August and September 2026.** The discussion distinguished simple asynchronous DMs from running a full messenger. The strongest objections were ongoing maintenance, spam, offline storage, multi-device recovery and uncertain demand. [pkc-js issue 51](https://github.com/pkcprotocol/pkc-js/issues/51) also records why putting private conversations in ordinary replies makes unrelated people carry them.
- **October and November.** XMTP announced a move to self-hosted deployments. Our [experiment](../prototypes/xmtp-recipient-backend/) delivered a message across two users' different home services by opening a second client on the recipient's service. The conversation lived there. The experiment did not transfer it to a new host.
- **December.** We revisited the decision in light of cross-app sign-in, Seedit profiles and the flagship's mobile work. A [discussion of Matrix and Discord alternatives](https://x.com/vaxryy/status/2136555690973897024) and an [earlier observation about network effects](https://x.com/vaxryy/status/2020960889722093847) prompted the review. The case for a shared Bitsocial inbox is our hypothesis to test.

## Alternatives considered

| Approach | What it buys | Why we passed |
|---|---|---|
| One shared XMTP deployment | Ready-made encrypted conversations, delivery and SDKs | One operator mediates every conversation. An individual cannot take a live inbox to another deployment. |
| XMTP on each recipient's host | The prototype crossed provider boundaries | Senders need installations on other hosts. Who writes first determines where the conversation lives. Switching hosts remains unsolved. |
| Matrix | Federation and established encrypted clients | We would also have to manage Matrix identities, homeserver accounts, device verification and history migration when a user moves. |
| [Freenet River](../research/existing-networks.md#freenet-and-river) | Peers can validate messages while a room's owner is offline | Both people must share a room, and other members can see who exchanged DMs. Keep conversations independent of communities. Study peer validation for accepted contacts. |
| External contact links | A cheap way to advertise an existing messenger | Both people still need the same outside service. Links may be useful alongside DMs. |
| Encrypted public replies | Reuses existing publishing | Replication, public metadata, retention and moderation are poor fits for private mail. |

A temporary XMTP integration was attractive for speed. Our rough planning estimate for a reliable web and mobile integration was three to five months. Some UI work would carry over, but we would still need to replace routing, device enrollment and storage and migrate people's live conversations. We prefer to spend that effort proving the portable design. [Research and sources](../research/existing-networks.md)

## Staffing and investment

The initial team is Tommaso with AI coding assistance. **No dedicated messaging hire is planned for now.** Keep the first implementation independent of the pkc-js roadmap where possible. Use existing tools for implementation, tests and review. Keep product decisions, risk acceptance and release sign-off with people.

Review progress after six weeks of work. Look at a real offline exchange, evidence from Seedit, unresolved security or reliability problems and time taken from the flagship and hosting work. Six focused weeks might yield an alpha. With other work in parallel, a working two-host test is a reasonable checkpoint.

Reserve spending for operating the service, independent security review and specific gaps that testing reveals. Consider a specialist only if a concrete problem justifies it. AI assistance and a library audit alone cannot establish that the finished integration is safe.

Revisit the approach if the first experiments rule out a maintainable cross-platform implementation, if another stack demonstrates live provider migration with Bitsocial identity, or if the alpha shows that the value does not justify the operating burden. Record the evidence and any change of direction in a new decision.

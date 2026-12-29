# What Bitsocial already provides

**Source review · 28 December 2026.** The original 18 November survey used pkc-js `6b4e0f549`. The December review checked [pkc-js 0.0.198](https://github.com/pkcprotocol/pkc-js/tree/49a96e5451b3724440177305a37ae8067a26d1f9), the Seedit integration and shared account code. On 29 December [M0](../prototypes/native-dm/RESULTS.md) tested local accounts and native encryption. [M1](../prototypes/native-dm/M1.md) tested delegated profile discovery and two mailboxes on loopback.

**Start with a separate library and mailbox.** Bitsocial has an identity to address and a place to look up public information. We found no private inbox API in pkc-js. The open integration question is how to publish and refresh an owner-authorized mailbox record safely. [Proposed design](../how-it-could-work.md) · [M0 checks](../PLAN.md#m0-encrypted-exchange)

## Seedit integration

| Integration point | Existing behavior | Work for the alpha |
|---|---|---|
| [Profile lookup](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/hooks/use-author-profile.ts#L36-L48) | Distinguishes loading, found, missing and unavailable profiles. | Resolve the intended author's key and independently verify their current mailbox authorization. A profile alone does not mean DMs are enabled. |
| [Profile attribution](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/lib/utils/author-profile-utils.ts#L4-L18) | Uses the published record and compares the embedded signer's address with the profile. | Bind first contact to the verified signer. Exclude pseudonymous posts and distinguish an author's original post from someone else's repost. |
| [Modern inbox](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/app.tsx#L285-L288) and [classic inbox](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/app.tsx#L426-L429) | Both have routes for all, unread, comment replies and post replies. | Add separate private messages and requests. Preserve existing links, public reply state and counts. Use one account-scoped store across the two interfaces. |
| [Account and profile integration](https://github.com/bitsocialnet/seedit/pull/933) | The client has sign-in and profile hosting flows. | Reuse the active Bitsocial identity. Explicitly enable chat and authorize each installation. Support a local identity without a Forge login. |

### Account boundary checked in M0

1. [Hooks 0.11.1](https://github.com/bitsocialnet/bitsocial-react-hooks/blob/v0.11.1/src/stores/accounts/account-generator.ts#L142-L162) creates an Ed25519 signer, assigns its address to the author and derives a wallet separately. The test uses the signer's key address. A wallet or a local account ID cannot select the recipient.
2. [Seedit sign-in](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/hooks/use-sign-in.ts#L46-L78) serializes session changes and checks both active ID and signer. [Import and login](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/hooks/use-sign-in.ts#L244-L312) activate an account by signer address. A changed service binding needs confirmation. [Leaving](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/hooks/use-sign-in.ts#L314-L357) switches back to a guest. Hosting credentials and chat device approval have separate lifecycles.
3. [The test adapter](../prototypes/native-dm/scripts/seedit.mjs) opens the [account editor](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/hooks/use-account-data-editor.ts#L9-L24) in disposable sessions and supplies an in-page signing callback. The real import form invalidated the previous client. A production integration should use the active account store directly, clear visible state on change and explicitly authorize each device. Never scrape the editor in a shipping client.
4. [Resolve a name](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/hooks/use-author-profile-address.ts#L4-L22) to a key, check the published attribution above and pin the selected address separately from any record supplied by a host. M0 injects that address from the other local Seedit session. M1 starts from the original author key and resolves the mailbox independently. Selection from a post remains part of M2.
5. [Classic](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/views/inbox/inbox.tsx#L48) and [modern](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/views/modern-inbox/modern-inbox.tsx#L33) use [the same notification hook](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/hooks/use-inbox.ts#L7-L39). It manages public notifications, filtering and read state. A private inbox must keep separate actions, counts and storage. No inbox route was changed in M0.

Switching between modern and classic Seedit tests two views of the same stored state. Proving **cross-app** continuity requires independent storage, separate device authorization and a second client.

## Profiles are public

The [M1 fixture](../prototypes/native-dm/scripts/m1/fixture.mjs) creates a delegated author community with the original Seedit address as anchor and owner. The browser signs the anchor record for the publisher. A separate PKC instance resolves the profile by author address. Its verified `raw.communityIpfs.suggested` contains `uiType: "author"` and the experimental `bitsocialChat` object. The client checks the owner signature over that object independently of the delegate. The test republished a changed endpoint, a replacement and a revocation. None silently redirected a pinned conversation. A delegate can still withhold the latest signed record. This local extension has no reserved status or network-wide freshness guarantee.

An [author community](https://github.com/pkcprotocol/pkc-js/blob/49a96e5451b3724440177305a37ae8067a26d1f9/docs/protocol/author-communities.md) can restrict who posts. Accepted comments are still public records. A profile may help locate a mailbox, but ordinary profile replies cannot provide private storage.

A [delegated profile](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-14.md#security-considerations) uses a separate publishing key held by the host. A valid profile can still contain material chosen by the delegate. Verify the owner's own signature on the messaging authorization. The [existing publish path](https://github.com/pkcprotocol/pkc-js/blob/49a96e5451b3724440177305a37ae8067a26d1f9/docs/protocol/author-communities.md#L418-L427) lets the owner sign on the client. Never hand a mailbox operator an author's signing key.

## Account access and history

- Draft [BSIP-23](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-23.md) describes the ability to keep one's keys and choose endpoints across apps. Carry that principle into inbox discovery and host migration.
- Draft [BSIP-26](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-26.md#what-an-account-is) restores the author key through a compatible account service. That does not restore encrypted chat history or prove an installation should receive it.
- The [experimental encrypted sync in the hooks](https://github.com/bitsocialnet/bitsocial-react-hooks/blob/64c2cae5c2352de6cb5c5a59d4bb6a1fd2cf7983/docs/reference.md#encrypted-account-sync) uses an opt-in store and covers public activity history, subscriptions and blocks. It has signer eligibility restrictions. Review its account isolation and retry behavior. It supplies neither live message delivery nor device membership.
- [Wallet proofs](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-22.md) are optional and can refer to an external wallet. The [XMTP identity check](../prototypes/xmtp-recipient-backend/#december-identity-check) illustrates why a wallet is unsuitable as the permanent inbox identifier.

## Encryption and abuse controls

The [pkc-js challenge exchange](https://github.com/pkcprotocol/pkc-js/blob/49a96e5451b3724440177305a37ae8067a26d1f9/docs/encryption.md) derives a shared secret from the parties' keys. It does not provide a messaging session with forward secrecy, changing devices or history recovery. The [M0 prototype](../prototypes/native-dm/) uses a separate OpenMLS group for each tested pair.

A community's posting challenges run in its publishing path. Direct mailbox requests bypass that path. An operator could apply its own checks to unsolicited requests, but reuse of the Node challenge package for this purpose has not been demonstrated. See [Freenet and River](existing-networks.md#freenet-and-river) for the tradeoff between private checks and availability.

## Public chat research retained for later

| Access path | Finding |
|---|---|
| Built-in libp2p | [heliaNode](https://github.com/pkcprotocol/pkc-js/blob/49a96e5451b3724440177305a37ae8067a26d1f9/src/helia/libp2pjsClient.ts#L32-L47) exposes pubsub to consumers such as [pubsub-voting](https://github.com/bitsocialnet/pubsub-voting). [Seedit's default browser configuration](https://github.com/bitsocialnet/seedit/blob/947dcb4f65dfc0305a7cf4b325db57e5b6c8eb2b/src/lib/p2p-browser-config.ts#L4-L21) enables this path. Gateway mode does not. |
| Kubo | The underlying [pubsub client](https://github.com/pkcprotocol/pkc-js/blob/49a96e5451b3724440177305a37ae8067a26d1f9/src/types.ts#L152-L160) is marked private. |
| Public method | [pubsubSubscribe](https://github.com/pkcprotocol/pkc-js/blob/49a96e5451b3724440177305a37ae8067a26d1f9/src/pkc/pkc.ts#L1386-L1392) registers an empty handler. |
| PKC RPC | The [registered methods](https://github.com/pkcprotocol/pkc-js/blob/49a96e5451b3724440177305a37ae8067a26d1f9/src/rpc/src/index.ts#L412-L434) cover specific publications and subscriptions. They do not expose a general room transport. |

This could support a separate public-room experiment for some clients. Private messages must keep working without a shared pubsub topic.

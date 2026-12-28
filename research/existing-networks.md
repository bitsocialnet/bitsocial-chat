# Existing networks

**Decision · 28 December 2026.** [Proceed directly to native Bitsocial DMs](../decisions/2026-12-28-native-dms.md). The useful question for each alternative is what happens when Alice on Seedit contacts Bob on another app, they use different hosts and one later moves. Reuse proven components where they fit.

The XMTP experiment dates to November 2026. The review below revisits XMTP, Matrix, Nostr and Freenet on 28 December. Only the XMTP prototype has local delivery results here. The other comparisons are based on documentation and source.

## XMTP changed in October 2026

On 21 October XMTP [announced the transition to self-hosting](https://blog.xmtp.org/self-hosted-xmtp/). It scheduled the hosted development and production networks to close on 1 February 2027. The [open-source stack](https://github.com/xmtp/libxmtp) includes a backend using PostgreSQL, client SDKs and MLS encryption. The deployment operator handles storage, retention, access, availability and rate limits. Forge would take on those duties if it ran the deployment. [Operations](https://xmtp.org/deploy/overview/) · [Messaging security](https://xmtp.org/protocol/security/)

### No federation

The [migration guide](https://xmtp.org/get-started/migrate-to-self-hosted/) explicitly requires all participants in a conversation to use the same deployment. A deployment can move to another URL while keeping its identifier. A user's local database is tied to that identifier. Moving the entire service is a different operation from one person moving their inbox.

- **One backend for all apps** enables cross-app messaging while everyone depends on the same operator.
- **Connecting to each recipient's backend** worked in our [two-host test](../prototypes/xmtp-recipient-backend/). Alice registered on B to contact Bob. His reply remained on B. Authentication was disabled and the test never moved Bob elsewhere.
- **Reusing a library** remains possible. Choosing a cryptographic implementation still leaves Bitsocial responsible for delivery, device management and portability.

### Bitsocial keys as XMTP identities

The November demo used the same secret bytes for the Bitsocial signing key and the Ethereum identity accepted by the XMTP [signer API](https://xmtp.org/sdk/signer/). That describes the test data. Seedit's [hooks 0.11.1](https://github.com/bitsocialnet/bitsocial-react-hooks/blob/v0.11.1/src/lib/chain/chain.ts#L196-L233) derive a separate wallet key for new accounts. Legacy wallets and external wallets complicate the mapping. A [BSIP-22](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-22.md#security-considerations) proof establishes wallet control at signing time. It does not designate a current inbox.

The [December identity check](../prototypes/xmtp-recipient-backend/#december-identity-check) confirmed that an adjusted XMTP signer can match new built-in wallets. This fixes a test assumption without addressing provider portability. Native DMs will use dedicated messaging keys authorized by the author.

### What the SDK still leaves to an app

- [Device sync](https://xmtp.org/sdk/sync/) shares consent and certain key material. Past messages need a separate [archive](https://xmtp.org/sdk/backups/). Imported conversations can be read-only until the new installation joins. Test history retrieval and the next live reply separately.
- [Consent](https://xmtp.org/sdk/consent/) helps an app filter requests. A denied state alone does not prevent submissions. Test host resource use even when the recipient never opens a request.
- [React Native and Expo](https://xmtp.org/get-started/react-native/) support makes a mobile integration plausible. The browser has separate storage and [push limitations](https://xmtp.org/sdk/push-notifications/). Our November demo only exercised Chromium and Node.

## Matrix

[Matrix homeservers federate](https://matrix.org/docs/matrix-concepts/elements-of-matrix/). Two users can exchange messages across operators. An embedded client could hide much of the Matrix account UI. It would still have to connect a Bitsocial key to a Matrix account, handle [device verification and key backup](https://github.com/matrix-org/matrix-js-sdk#end-to-end-encryption-support) and deal with [moving DMs to a new account](https://matrix.org/docs/chat_basics/matrix-for-im/). Federation solves reachability across servers. Portable identity and live conversation migration remain distinct requirements.

## Freenet and River

[River](https://freenet.org/river/) demonstrates something useful. A member can send while the room owner is offline because Freenet peers holding the room can validate updates themselves. The [Bitsocial comparison](https://github.com/bitsocialnet/bitsocial-docs/blob/69a7518e42e185449e9a5e3d3ed226f2649a87a8/comparisons/freenet.md) explains the cost. Peers need evidence they can all check. A Bitsocial node can privately change its spam checks, but a new decision by that node needs it to be reachable.

### Why River does not replace the mailbox

- **Scope.** Both people must belong to the same room. Their [identities are scoped to that room](https://github.com/freenet/river/blob/e274e196a09a2b50db2cd70e309ff43416455683/README.md#privacy-model). Bitsocial users should be able to meet on one public thread and keep talking after leaving that community.
- **Metadata.** The [room holds encrypted DMs](https://github.com/freenet/river/blob/e274e196a09a2b50db2cd70e309ff43416455683/common/src/room_state/direct_messages.rs#L1-L49). The [outer record](https://github.com/freenet/river/blob/e274e196a09a2b50db2cd70e309ff43416455683/common/src/room_state/direct_messages.rs#L280-L297) identifies sender, recipient and time. Other room members can see which room identities exchanged messages. Putting the same information next to public Bitsocial posts would expose relationships across communities.
- **Independence.** A room ban can remove DMs involving a member from replicated room state. Community moderation should not control an already accepted private conversation between two people. A recipient can still block the other person.
- **Browser trust.** The River demo uses a hosted peer that holds keys. Running one's own peer changes that trust boundary. Seedit should work in a browser with keys under the user's control.

River [reverted a separate room-linked inbox](https://github.com/freenet/river/pull/238) and distinguishes [in-room DMs](https://github.com/freenet/river/issues/230) from messaging across contexts. [Freenet Mail](https://github.com/freenet/mail/blob/f7fafa30d4ef03203c6f014182c06d243f66d273/README.md) is a closer comparison for the latter. It uses a per-user inbox with anti-flood tokens on Freenet and describes itself as pre-alpha. It would introduce a second network and identity system.

### What to borrow

1. **Separate first contact from ongoing delivery.** Let the recipient's chosen service apply its own checks to new requests. After acceptance, explore a bounded, revocable permission a second delivery host can verify even if the primary is down. This is a Bitsocial experiment inspired by peer validation. River does not provide this scheme. See the [outage test](../how-it-could-work.md#optional-backup-delivery).
2. **Bound both individual and total storage.** River [limits each pair and the room as a whole](https://github.com/freenet/river/blob/e274e196a09a2b50db2cd70e309ff43416455683/common/src/room_state/direct_messages.rs#L79-L118). Limit each sender, each inbox and all pending requests. Reserve capacity for accepted contacts so a flood of strangers cannot evict their unread messages.
3. **Test stale copies coming back.** River uses [recipient-signed deletion records](https://github.com/freenet/river/blob/e274e196a09a2b50db2cd70e309ff43416455683/common/src/room_state/direct_messages.rs#L51-L66) to stop old copies reappearing. Test deletion, blocking and expiry under concurrent offline changes and different replay orders. Deleting a particular message does not prevent a new one.

## Other approaches

- **Nostr.** [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md) lets recipients announce preferred DM relays. Study this for discovery and sender-side history. Publishing a mailbox location need not publish contact relationships.
- **SimpleX.** Pairwise relay queues without global user identifiers offer another reference for private routing. We still need a way to contact a Bitsocial author directly. [Protocol overview](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/overview-tjr.md)
- **Waku.** A possible transport, unevaluated here. See the [earlier conversation with the developers](https://forum.vac.dev/t/waku-brain-dump-conversation-with-plebbit-devs/506).
- **Berty and Keet.** Suggested for study. No evaluation here.
- **External contact links.** The proposed `author.dmServices` field could advertise another handle. It only helps people who share an outside service.

## Earlier examples

The August discussion also considered [Coinbase Wallet's XMTP integration](https://help.coinbase.com/en-au/wallet/messaging/info) and [Meta's cross-app messaging proposal](https://about.fb.com/news/2019/03/vision-for-social-networking/). These are historical examples. Neither measures demand among Bitsocial users.

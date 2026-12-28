# Historical experiment with two XMTP backends

> **28 December 2026** — Retained for reproducibility. [Native DMs starting in Seedit](../../PLAN.md) supersede this approach. The experiment uses disposable keys and an earlier wallet derivation. Do not copy its key handling into an app or use real accounts.

XMTP backends do not federate ([research note](../../research/existing-networks.md#no-federation)). This prototype tests one way around that. **The sender's client connects to the recipient's backend and delivers there.**

**November result.** Run on 2026-11-20 against two local backends (`ghcr.io/xmtp/backend:8.0.0-rc4`) with `@xmtp/node-sdk` 8.0.0-rc4, `@pkcprotocol/pkc-js` 0.0.153 and `ethers` 5.8.0 on Node 22. All fifteen checks passed on three runs in Node, and on three runs [in a browser](#in-a-browser).

On 2026-11-26 the prototype moved to pkc-js 0.0.163. Since 0.0.155, pkc-js rejects an `author.wallets` entry whose proof is not signed as [BSIP-22](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-22.md) defines, so the wallet is now signed and checked that way, as bitsocial-react-hooks 0.4 does. The five checks that need no backend passed in Node and in the browser production build. The ten that need the backends were not run again.

The 19 December [dependency update](https://github.com/bitsocialnet/bitsocial-chat/pull/2) moved the pin to pkc-js 0.0.194. The November results apply to the versions tested then. The December review did not rerun delivery.

## December identity check

On 28 December we compared ten disposable signing seeds using the prototype's `@xmtp/node-sdk` 8.0.0-rc4 signer and the default wallet derivation in [hooks 0.11.1](https://github.com/bitsocialnet/bitsocial-react-hooks/blob/v0.11.1/src/lib/chain/author-wallet-proof.ts#L152-L161), the version [Seedit pins](https://github.com/bitsocialnet/seedit/blob/e564985ce65d623f677d8ecb8a8c19c235d1f9ae/package.json#L14). This was a local identity comparison without a backend.

| What the XMTP signer received | Matches with the new default wallet |
|---|---:|
| Raw author seed, as in this prototype | 0 of 10 |
| Separately derived wallet key from the hooks | 10 of 10 |

All ten new wallet proofs verified. The second row was a separate check. The demo below still uses the first method. The results say nothing about delivery, legacy accounts, wallet rotation or device recovery. A wallet proof cannot tell a sender where a user currently wants to receive messages.

## What It Does

Two backends stand in for two Bitsocial hosts. Alice keeps her mailbox on host A, Bob on host B. The demo follows the November account model. pkc-js generates each key, the same 32 bytes supply the Ethereum key, and pkc-js signs a comment carrying `author.wallets.eth`. The comment is never published.

Alice learns Bob's XMTP identity only from his signed comment.

| Step | Outcome |
|---|---|
| The 32 key bytes give the Ed25519 public key that signed the comment, and the author's address | Yes |
| pkc-js signs a comment carrying `author.wallets.eth` | Works, and `author` is among the signed fields |
| Alice checks `author.wallets.eth` in Bob's comment against his Bitsocial address | Valid |
| The same comment with the wallet address swapped for another | Rejected |
| The XMTP identity made from Bob's key bytes | Equal to `author.wallets.eth.address` |
| Each user registers on their own backend, signing in with their Bitsocial key bytes | Works |
| From host A, Alice asks whether Bob is reachable | No |
| From host A, Alice opens a DM to Bob | Refused with `inbox id for address … not found` |
| Alice opens a second client on host B with the same key | Works, with no step for Alice beyond the connection |
| Alice's inbox ID on host A and on host B | Identical |
| From host B, Alice asks whether Bob is reachable | Yes |
| Alice sends Bob a DM, addressed by the identity read from his comment | Works |
| Bob, who only ever used host B, receives it | Yes, as a conversation awaiting his consent |
| Bob looks up who sent it | The sender's inbox resolves to the `author.wallets.eth` address in Alice's comment, and so to her Bitsocial address |
| Bob replies, and Alice reads it through her host-B client | Works |
| Alice looks for the conversation on host A | It is not there |

## In a Browser

[browser/main.js](browser/main.js) ran the same fifteen checks in one Chromium 156 tab with `@xmtp/browser-sdk` 8.0.0-rc4 and the browser build of pkc-js. All checks passed on three loads with the Vite dev server on 20 November 2026. On 21 November the production build passed on three loads through `vite preview` and one through a plain static server.

- **The backend takes browser clients as it is.** The page was on a different origin from both backends and needed no proxy and no extra backend setting.
- **One tab held three XMTP clients at once**: Alice on host A, Alice on host B, and Bob on host B. Each got its own database in the browser's private file storage (OPFS), in a folder named after the backend's identifier.
- **The page needs no special headers.** It was not cross-origin isolated.
- **pkc-js made the keys and signed the comments in the browser**, the way it does in Seedit or 5chan.
- **The download was about 5 MB compressed, almost all of it XMTP.** Measurements cover the files the page and its worker requested from the production build.

  | | Uncompressed | gzip, level 9 | Brotli, level 11 |
  |---|---|---|---|
  | The whole page | 47.5 MB | 8.6 MB | 5.2 MB |
  | XMTP alone, from a build that only imports the SDK | 45.4 MB | 8.0 MB | 4.8 MB |

  The tested version shipped two WebAssembly files, a 40.7 MB one loaded by its worker and a 3.0 MB one loaded on the page. Of the 40.7 MB, 23.4 MB is the name section, which holds function names for debugging. Each file was fetched once although the tab opened three clients. This page loads XMTP as soon as it opens. An app could load it only when the user opens their messages, which was not tried. Whether the SDK still works with the name section removed was not tested.

The browser runs did not cover Firefox, Safari, phones, two tabs on the same account, clearing site storage or protection of the local database at rest. Everything ran on one machine, so the test did not measure load time on a real network.

## What This Shows

- Alice's two clients had the same inbox ID but different conversation lists.
- Alice could reach Bob only after registering on his host. Both sides knew which backend to use in advance.
- The test compared the incoming identity with a known wallet in Alice's local fixture. It did not discover an arbitrary author's Bitsocial identity from a wallet.
- Bob's client listed the first conversation as a request. The demo logs the pending request count but only asserts receipt of the text. It did not enforce a one-request limit against a persistent sender.

## What It Costs

- **The conversation lives on the recipient's backend.** Alice sees Bob's reply only through her connection to host B. Her client must check every backend where she has a conversation, each with a separate local database and device registration.
- **A host must let strangers register.** Alice had to create an inbox on host B before she could send. These backends ran with authentication off. A host that turns it on shuts out everyone it has not given a credential, so an open host has only rate limits and consent between it and spam.
- **Exit remains unsolved.** This prototype did not move Bob to another deployment. Importing an [archive](https://xmtp.org/sdk/backups/) does not by itself grant live conversation membership.
- **Who hosts a conversation is decided by who writes first.** If Bob had written first, the conversation would live on host A.

## What It Does Not Show

- Group chats, attachments or push notifications.
- A user with two devices.
- Any load, or more than two backends.
- A comment fetched from the network. The demo signed a comment locally but did not verify its Ed25519 signature. A real client must verify the carrying publication as well as the wallet proof before trusting either identity.
- An account with no `author.wallets.eth`, or one whose wallet was made from a different key.
- An existing account. The keys were generated for the test.
- A backend with authentication or non-default rate limits.

## Run It

For historical reproduction only. The [native plan](../../PLAN.md) needs none of these commands. Use Docker and Node 22.23.5+ (22.x) or 24.22.3+ (24.x). The backends listen on `127.0.0.1` only.

**Use disposable data.** The script deletes and recreates `./data` on each run and exits non-zero if a required check fails. The final Compose command removes this project's volumes.

```bash
npm install --ignore-scripts
```

```bash
npm rebuild better-sqlite3
```

```bash
docker compose up -d --wait
```

```bash
node demo.mjs
```

```bash
docker compose down -v
```

For the browser run, start the backends as above, then start the page and open `http://localhost:5180`. It runs on load and lists each check.

```bash
npm run browser
```

For a production build, build the page and serve it, then open `http://localhost:5181`.

```bash
npm run browser:build
```

```bash
npm run browser:preview
```

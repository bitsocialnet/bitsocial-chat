# Running a private test mailbox

This is the M1 prototype. Use synthetic data, new test accounts and a private network. The [complete two-host demonstration](../README.md#run-m1) creates its own accounts, services, profile node and keys. These instructions run one standalone mailbox. They do not enable a Seedit inbox.

## Start one installation

Use Node 24 LTS and the [Rust and WebAssembly prerequisites](../README.md#run-the-proof). From `prototypes/native-dm`, build the owner and KeyPackage verifier and start the service.

```sh
./scripts/build-web.sh
umask 077
mkdir -p "$HOME/.local/share/bitsocial-m1-a"
export M1_DB="$HOME/.local/share/bitsocial-m1-a/mailbox.sqlite"
export M1_TOKEN="$(openssl rand -hex 32)"
export M1_PORT=8787
export M1_APP_ORIGIN=http://127.0.0.1:7777
node mailbox/server.mjs
```

Keep the invitation secret in the operator's private environment. Use the same database, origin and secret when restarting. For B use a separate directory, process, port and fresh secret. The host needs neither Kubo nor a profile signing key. Run the separate PKC profile node beside it. Keep the database and its WAL and SHM files outside public web roots, IPFS and sync directories.

- The listener binds to `127.0.0.1`. Its default advertised origin is the corresponding loopback URL. The optional `M1_ORIGIN` specifies an exact HTTPS origin behind a trusted TLS terminator. No path, credentials or trailing slash. The sender signs this origin. Redirects fail.
- Set `M1_APP_ORIGIN` to the exact allowed browser origin. Requests carrying any other Origin are rejected. The client also restricts destination origins. Leave access logs, body capture and third-party analytics off. Do not expose this prototype to the public internet.
- Enroll each local owner through a trusted test client with the host's invitation and an owner-signed route. The invitation also gates replacement and revocation. Possession allows creating local accounts, so share it only with trusted testers. External senders need their own signed identities and no invitation from the receiving host.
- Publish **only** the returned public route in the owner's signed profile extension. A delegate can carry the signed object. The client separately verifies the original author and pins the route. Refresh the extension after a device change. [The fixture](../scripts/m1/fixture.mjs) shows the integration with the isolated profile node. There is no production profile editor or unattended renewal.
- Test public discovery with `GET /m1/route/<author>`. An unavailable, revoked or expired route returns HTTP 404. Fetching the inbox, submitting or acknowledging a message requires an authenticated POST. See the [wire notes](../INTEROP.md#m1-mailbox-experiment).

## Operational limits

The service uses synchronous SQLite transactions with WAL and full synchronization. A successful response follows commit. Shutdown with Ctrl-C or SIGTERM. Expiration runs at startup, before authenticated operations and once per minute. A crash restart uses the same files. Do not copy a running database without its WAL or restore an older snapshot over a live host. An old copy can restore spent keys, old permissions or deleted ciphertext.

Per inbox, two request slots include abandoned reservations and undecided downloads. Up to eight fresh reservations are allowed per rolling day, across identities. Each burns one one-use KeyPackage. At most 12 available packages, 64 accepted or outgoing contacts, 16 unread contact messages and 1,024 unexpired contact receipts are allowed. The mailbox never evicts older messages to admit new ones. The host also limits connections and incoming requests. These test budgets cannot guarantee availability under sustained abuse.

Messages expire within four days. An authenticated download acknowledgement drops the queued ciphertext and preserves the identifier and body hash until the deadline. The sender's accepted status records storage only. Host clocks and browser clocks need to agree within 30 seconds. Owner grants last at most 14 days. Use fresh sessions when grants expire. Replacing a device invalidates its access and discards undelivered content for that device. The owner must manage publication separately.

The operator sees both author addresses, timing, sizes, IP addresses, device records, consent and block state. Logical deletion cannot erase earlier copies, SQLite remnants or another participant's history. A lost database loses pending deliveries. A lost browser profile loses local history and keys. No backups, failover, remote wipe, migration or operator-independent revocation are provided.

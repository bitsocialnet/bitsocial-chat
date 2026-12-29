import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { network } from '../scripts/m1/network.mjs'
import { Account, Host } from '../scripts/m1/fixture.mjs'
import { DAY, RETENTION } from '../web/mail-protocol.mjs'

const first = 'Offline request ' + crypto.randomUUID()
const reply = 'Private reply ' + crypto.randomUUID()
const byId = (entries, id) => entries.find(entry => entry.id === id)
const phase = (state, peer) => state.contacts.find(c => c.peer === peer)?.phase
const forced = { force: true }

function inbox(host, owner) {
  const db = new DatabaseSync(host.filename, { readOnly: true })
  try {
    return db.prepare('SELECT kind,id,proof FROM inbox WHERE owner=? AND proof IS NOT NULL').all(owner)
  } finally { db.close() }
}

async function checkPrivate(host, secrets) {
  for (const suffix of ['', '-wal']) {
    const bytes = await readFile(host.filename + suffix)
    for (const text of [...secrets, host.registration]) assert(!bytes.includes(Buffer.from(text)), 'cleartext found on host')
  }
}

async function reorder(page) {
  await page.evaluate(() => {
    const original = window.fetch
    window.fetch = async (...args) => {
      const result = await original(...args)
      if (!result.url.endsWith('/m1/fetch') || !result.ok) return result
      window.fetch = original
      const { items } = await result.json()
      items.reverse()
      items.push(items[0])
      return Response.json({ items })
    }
  })
}

async function lostResponse(page, op) {
  // The actual HTTP request completes. Drop its successful result between
  // fetch and the client reading the receipt, exactly once.
  await page.evaluate(op => {
    const original = window.fetch
    window.dropped = 0
    window.fetch = async (...args) => {
      const result = await original(...args)
      if (result.url.endsWith('/m1/' + op) && result.ok) {
        window.fetch = original
        window.dropped = result.status
        throw new TypeError('simulated lost response')
      }
      return result
    }
  }, op)
}

async function raceTabs(account) {
  const other = await account.tab()
  try {
    await Promise.all([account.call('flush', forced), other.evaluate(() => window.box.flush({ force: true }))])
    return (await account.call('status')).outbox
  } finally { await other.close() }
}

async function failCommit(page, op, writeNumber = 1) {
  await assert.rejects(page.evaluate(async ({ op, writeNumber }) => {
    const original = IDBObjectStore.prototype.put
    try {
      IDBObjectStore.prototype.put = function (...args) {
        if (this.transaction.db.name === 'bitsocial-chat-m1-v1' && --writeNumber === 0) {
          throw new Error('interrupted local write')
        }
        return original.apply(this, args)
      }
      return await window.box[op]()
    } finally { IDBObjectStore.prototype.put = original }
  }, { op, writeNumber }), /interrupted local write/)
}

async function crossedRequests(alice, bob) {
  // Both one-use reservations must have committed before either host can
  // authorize the reply path. Only network timing is controlled here.
  const gate = Promise.withResolvers()
  let arrived = 0
  const timeout = setTimeout(() => gate.resolve(), 15_000)
  async function send(from, to) {
    const id = await from.call('queue', to.author, 'crossed request')
    await from.page.exposeFunction('waitForReservation', () => {
      if (++arrived === 2) gate.resolve()
      return gate.promise
    })
    await from.page.evaluate(() => {
      const original = window.fetch
      window.fetch = async (...args) => {
        if (String(args[0]).endsWith('/m1/expect')) {
          window.fetch = original
          await window.waitForReservation()
        }
        return original(...args)
      }
    })
    return byId(await from.call('flush'), id)
  }
  const [winner, other] = alice.author < bob.author ? [alice, bob] : [bob, alice]
  try {
    const statuses = await Promise.all([send(winner, other), send(other, winner)])
    assert.equal(arrived, 2)
    assert.deepEqual(statuses.map(entry => entry.status), ['accepted', 'terminal'])
    assert.equal(statuses[1].reason, 'incoming-request')
    const incoming = await other.call('pull')
    assert.deepEqual(incoming.rejected, [])
    assert.equal(phase(incoming, winner.author), 'pending')
    assert.equal(incoming.history.filter(item => item.from === winner.author).length, 1)
    await other.call('decide', winner.author, 'accept')
    const id = await other.call('queue', winner.author, 'accepted crossed request')
    assert.equal(byId(await other.call('flush'), id).status, 'accepted')
    assert.equal(phase(await winner.call('pull'), other.author), 'accepted')
  } finally { clearTimeout(timeout) }
}

test('two real Seedit accounts, independent mailboxes and a private PKC network', { timeout: 240_000 }, async t => {
  const root = await mkdtemp(join(os.tmpdir(), 'bitsocial-m1-'))
  const a = new Host(root, 'host-a')
  const b = new Host(root, 'host-b')
  const accounts = []
  let net
  t.after(async () => {
    try {
      await Promise.all(accounts.map(account => account.dispose()))
    } finally {
      await Promise.all([a.stop(), b.stop(), net?.close()])
      await rm(root, { force: true, recursive: true })
    }
  })
  await Promise.all([a.start(), b.start()])
  net = await network()
  const create = async (name, host, count = 4) => {
    const account = new Account(root, name, net, [a, b])
    accounts.push(account)
    await account.open()
    return account.enroll(host, count)
  }
  const alice = await create('alice', a)
  const bob = await create('bob', b, 8)
  assert.notEqual(alice.author, bob.author)
  for (const [host, member, visitor] of [[a, alice, bob], [b, bob, alice]]) {
    const get = peer => fetch(host.origin + '/m1/route/' + peer.author)
    assert.deepEqual((await (await get(member)).json()).route, member.route)
    assert.equal((await get(visitor)).status, 404)
  }
  t.diagnostic('Distinct owner-signed mailbox routes resolved through PKC. No cross-host registration.')
  await bob.close()
  const id = await alice.call('queue', bob.author, first)
  assert.equal(byId((await alice.call('status')).outbox, id).status, 'queued')
  await lostResponse(alice.page, 'put')
  const uncertain = byId(await alice.call('flush'), id)
  assert.equal(uncertain.status, 'retryable', uncertain.reason)
  assert.equal(await alice.page.evaluate(() => window.dropped), 200)
  assert.deepEqual(inbox(b, bob.author).map(row => row.id), [id])
  const proof = JSON.parse(inbox(b, bob.author)[0].proof)
  const { packet, grant } = JSON.parse(proof.body)
  for (const encoded of [packet.message, packet.welcome]) {
    assert(!Buffer.from(encoded, 'base64url').includes(first))
  }
  await checkPrivate(b, [first])
  await alice.close()
  await Promise.all([a.stop(true), b.stop(true)])
  await Promise.all([a.start(), b.start()])
  await alice.open()
  const confirmed = byId(await raceTabs(alice), id)
  assert.equal(confirmed.status, 'accepted', confirmed.reason)
  assert.equal(confirmed.attempts, 2)
  await assert.rejects(alice.call('queue', bob.author, 'second request'), /cannot-send/)
  await bob.open()
  await bob.page.route(b.origin + '/m1/ack', route => route.abort())
  const received = await bob.call('pull')
  assert.deepEqual(received.rejected, [])
  assert.equal(phase(received, alice.author), 'pending')
  assert.deepEqual(received.history.map(item => item.text), [first])
  assert.equal(received.pendingAcks, 1)
  assert.equal(inbox(b, bob.author).length, 1)
  await bob.close()
  await bob.open()
  await lostResponse(bob.page, 'ack')
  const repeated = await bob.call('pull')
  assert.deepEqual(repeated.history.map(item => item.text), [first])
  assert.equal(repeated.pendingAcks, 1)
  assert.equal(inbox(b, bob.author).length, 0)
  assert.equal((await bob.call('pull')).pendingAcks, 0)
  await lostResponse(bob.page, 'decide')
  await assert.rejects(bob.call('decide', alice.author, 'accept'), /unreachable/)
  await assert.rejects(bob.call('queue', alice.author, reply), /cannot-send/)
  await bob.call('decide', alice.author, 'accept')
  const replyId = await bob.call('queue', alice.author, reply)
  assert.equal(byId(await bob.call('flush'), replyId).status, 'accepted')
  await checkPrivate(a, [reply, first])
  const answer = await alice.call('pull')
  assert.deepEqual(answer.rejected, [])
  assert.equal(phase(answer, bob.author), 'accepted')
  assert.deepEqual(answer.history.map(item => item.text), [first, reply])
  t.diagnostic('Lost successful PUT response, killed and restarted both hosts, restarted both apps, retried in two tabs, accepted one request and replied.')

  const send = async (text, sender = alice) => {
    const id = await sender.call('queue', bob.author, text)
    const entry = byId(await sender.call('flush'), id)
    assert.equal(entry.status, 'accepted', entry.reason)
    return id
  }
  const interrupted = await alice.call('queue', bob.author, 'one durable copy')
  await failCommit(alice.page, 'flush')
  assert.equal(inbox(b, bob.author).length, 0)
  await failCommit(alice.page, 'flush', 2)
  assert.deepEqual(inbox(b, bob.author).map(item => item.id), [interrupted])
  assert.equal(byId(await alice.call('flush'), interrupted).status, 'accepted')
  await failCommit(bob.page, 'pull')
  assert.deepEqual(inbox(b, bob.author).map(item => item.id), [interrupted])
  assert.equal((await bob.call('status')).history.length, 2)
  const reversed = [interrupted]
  for (let i = 1; i < 16; i++) reversed.push(await send('reordered ' + i))
  await reorder(bob.page)
  const reverseBatch = await bob.call('pull')
  assert.deepEqual(reverseBatch.rejected, [])
  assert.deepEqual(reverseBatch.history.slice(2).map(item => item.id), reversed.reverse())
  assert.equal(inbox(b, bob.author).length, 0)
  t.diagnostic('Interrupted local writes before send, after host commit and before ACK. Recovered a full 16-message batch backwards with a duplicate.')
  const before = await send('previous mail')
  const carol = await create('carol', a)
  const dan = await create('dan', b)
  const eve = await create('eve', a)
  await crossedRequests(carol, dan)
  t.diagnostic('Two simultaneous first reservations converged on one request. The other sender had to explicitly accept before replying.')
  await assert.rejects(carol.call('queue', bob.author, '🐝'.repeat(257)), /text-size/)
  await assert.rejects(alice.call('queue', bob.author, 'x'.repeat(4097)), /text-size/)
  const ignored = 'Ignore ' + crypto.randomUUID()
  const blocked = 'Block ' + crypto.randomUUID()
  const cId = await send(ignored, carol)
  const dId = await send(blocked, dan)
  await carol.close()
  await dan.close()
  const eId = await eve.call('queue', bob.author, 'retry after full')
  const full = byId(await eve.call('flush'), eId)
  assert.equal(full.reason, 'requests-full')
  assert.equal(full.status, 'retryable')
  const after = await send('contact during flood')
  const unread = inbox(b, bob.author)
  assert.deepEqual(unread.map(item => item.id).sort(), [before, cId, dId, after].sort())
  await checkPrivate(b, [ignored, blocked, 'contact during flood'])
  await reorder(bob.page)
  const mixed = await bob.call('pull')
  assert.deepEqual(mixed.rejected, [])
  assert.deepEqual(mixed.history.filter(item => [before, after].includes(item.id)).map(item => item.id), [after, before])
  assert.equal(mixed.history.length, reverseBatch.history.length + 4)
  assert.equal(mixed.contacts.filter(c => c.phase === 'pending').length, 2)
  assert.equal(byId(await eve.call('flush', forced), eId).reason, 'requests-full', 'ACK is not a decision')
  await bob.call('decide', carol.author, 'ignore')
  await bob.call('decide', dan.author, 'block')
  await assert.rejects(bob.call('queue', dan.author, 'must not send'), /cannot-send/)
  assert.equal(byId(await eve.call('flush', forced), eId).status, 'accepted')
  await eve.close()
  const decisions = await bob.call('pull')
  assert.equal(phase(decisions, carol.author), 'ignored')
  assert.equal(phase(decisions, dan.author), 'blocked')
  assert.equal(phase(decisions, eve.author), 'pending')
  assert(!decisions.history.some(item => item.text === ignored || item.text === blocked))
  await bob.call('decide', dan.author, 'unblock')
  t.diagnostic('Two pending requests blocked a third author without displacing earlier or new contact mail. Reversed the batch, repeated a packet, ignored, blocked and unblocked.')

  const stored = await send('persisted before outage')
  await bob.close()
  await b.stop(true)
  const deferred = await alice.call('queue', bob.author, 'three days offline')
  assert.equal(byId(await alice.call('flush'), deferred).status, 'retryable')
  const queued = await alice.call('queue', bob.author, 'saved without a send attempt')
  const publicMarker = 'Public posting control ' + crypto.randomUUID()
  await alice.publicPost(publicMarker)
  t.diagnostic('Seedit published and reloaded a public post with host B stopped. Independent PKC reader confirmed publication.')
  await alice.close()
  await a.stop(true)
  const elapsed = 3 * DAY
  await Promise.all([a.start(elapsed), b.start(elapsed)])
  await alice.open(elapsed)
  const original = (await alice.call('status')).outbox
  assert.equal(byId(original, deferred).status, 'retryable')
  assert.equal(byId(original, queued).status, 'queued')
  const recovered = await raceTabs(alice)
  for (const id of [deferred, queued]) assert.equal(byId(recovered, id).status, 'accepted', byId(recovered, id).reason)
  await bob.open(elapsed)
  const resumed = await bob.call('pull')
  assert.deepEqual(resumed.rejected, [])
  assert.equal(phase(resumed, eve.author), 'pending')
  assert.deepEqual(resumed.history.slice(-3).map(item => item.id), [stored, deferred, queued])
  assert.equal(inbox(b, bob.author).length, 0)
  const stale = await send('stored but not retrieved')
  await bob.close()
  assert.deepEqual(inbox(b, bob.author).map(item => item.id), [stale])
  await b.stop(true)
  const late = await alice.call('queue', bob.author, 'too late to deliver')
  assert.equal(byId(await alice.call('flush'), late).status, 'retryable')
  await alice.close()
  await a.stop(true)
  const expired = elapsed + RETENTION + 1
  await Promise.all([a.start(expired), b.start(expired)])
  await alice.open(expired)
  const terminal = byId(await alice.call('flush'), late)
  assert.equal(terminal.status, 'terminal')
  assert.equal(terminal.reason, 'expired')
  assert.equal(inbox(b, bob.author).length, 0)
  await bob.open(expired)
  const gone = await bob.call('pull')
  assert.equal(phase(gone, eve.author), undefined)
  assert.equal(phase(gone, carol.author), undefined)
  assert.deepEqual(gone.history, resumed.history.filter(entry => entry.id !== eId))
  assert.equal(byId((await alice.call('status')).outbox, stale).status, 'accepted', 'host receipt is not a read receipt')
  t.diagnostic('At +3 days queued, retryable and already stored mail survived. Beyond 4 days undelivered work expired locally and unread mail expired on the host.')
  const mustStop = async (route, reason) => {
    await bob.publishRoute(route)
    const id = await alice.call('queue', bob.author, 'must stay local')
    const failed = byId(await alice.call('flush'), id)
    assert.equal(failed.status, 'terminal')
    assert.equal(failed.reason, reason)
    assert.equal(inbox(b, bob.author).length, 0)
  }
  await mustStop({ ...bob.route, origin: a.origin }, 'owner-signature')
  await mustStop(await bob.call('replace', b.origin, b.registration), 'device-changed')
  await mustStop(await bob.call('revoke', b.origin, b.registration), 'revoked')
  t.diagnostic('Updated the delegated profile three times. Rejected a redirected endpoint, an unapproved replacement and a revoked device.')
  const blocks = await net.checkBlocks(publicMarker, [
    first, reply, ignored, blocked, id, replyId, cId, dId, eId, stale, late,
    packet.message, packet.welcome, Buffer.from(packet.message, 'base64url'), grant.keyPackage,
    'recipientKey', 'keyPackage', 'privateKey', a.registration, b.registration, 'must stay local',
  ])
  t.diagnostic('Found the public control in the isolated Kubo store. No private test markers in ' + blocks + ' local blocks.')
})

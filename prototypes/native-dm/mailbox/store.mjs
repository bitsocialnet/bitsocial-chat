import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import {
  address, fields, id, signature, verifyDelivery, verifyGrant, verifyRoute, verifyTarget,
  MailError, now, limits, requireThat, CLOCK_MARGIN, DAY,
} from '../web/mail-protocol.mjs'

const digest = value => createHash('sha256').update(value).digest('hex')

export class MailStore {
  constructor(filename) {
    this.db = new DatabaseSync(filename)
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS devices(
        owner TEXT PRIMARY KEY, sequence INTEGER NOT NULL, pin TEXT NOT NULL,
        expires INTEGER NOT NULL, active INTEGER NOT NULL, route TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS stock(
        owner TEXT, key TEXT, fingerprint TEXT UNIQUE, grant TEXT, expires INTEGER, spent INTEGER,
        PRIMARY KEY(owner,key)
      );
      CREATE TABLE IF NOT EXISTS contacts(
        owner TEXT, peer TEXT, phase TEXT, thread TEXT, pin TEXT, localKey TEXT, peerKey TEXT,
        expires INTEGER, PRIMARY KEY(owner,peer)
      );
      CREATE TABLE IF NOT EXISTS inbox(
        owner TEXT, peer TEXT, id TEXT, kind TEXT, expires INTEGER, hash TEXT, proof TEXT,
        PRIMARY KEY(owner,peer,id)
      );
      CREATE TABLE IF NOT EXISTS nonces(pin TEXT, nonce TEXT, expires INTEGER, PRIMARY KEY(pin,nonce));
      CREATE INDEX IF NOT EXISTS nonces_expiry ON nonces(expires);
      CREATE INDEX IF NOT EXISTS inbox_expiry ON inbox(expires);
    `)
  }

  get(sql, ...params) { return this.db.prepare(sql).get(...params) }
  run(sql, ...params) { return this.db.prepare(sql).run(...params) }
  close() { this.db.close() }

  prune() {
    const time = now()
    this.run('DELETE FROM nonces WHERE expires < ?', time)
    this.run('DELETE FROM stock WHERE expires <= ?', time)
    this.run('DELETE FROM contacts WHERE expires <= ?', time)
    this.run('DELETE FROM inbox WHERE expires <= ?', time)
  }

  route(owner) {
    address(owner)
    const device = this.get('SELECT * FROM devices WHERE owner=?', owner)
    requireThat(device?.active && device.expires > now(), 'unavailable', 404)
    return JSON.parse(device.route)
  }

  // No await inside the transaction. A successful response always follows
  // COMMIT, including a duplicate whose first response never reached the app.
  execute(op, proof, body, origin) {
    this.prune()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const { route, nonce, time } = proof
      requireThat(Math.abs(now() - time) <= CLOCK_MARGIN && now() < route.expires, 'stale-proof', 403)
      const consumed = this.run('INSERT OR IGNORE INTO nonces VALUES(?,?,?)', route.signature, nonce, time + CLOCK_MARGIN)
      requireThat(consumed.changes === 1, 'replayed-proof', 409)
      let result
      if (op === 'reserve' || op === 'put') {
        result = this.submit(op, proof, body)
      } else {
        requireThat(route.origin === origin, 'wrong-host', 403)
        if (op === 'enroll') result = this.enroll(route, body)
        else {
          requireThat(this.route(route.author).signature === route.signature, 'wrong-device', 403)
          result = this.own(op, route, body)
        }
      }
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  enroll(route, body) {
    fields(body, 'grants')
    const previous = this.get('SELECT * FROM devices WHERE owner=?', route.author)
    if (previous?.pin === route.signature) return { enrolled: route.enabled }
    requireThat(!previous || route.sequence > previous.sequence, 'stale-device', 409)
    requireThat(route.enabled || body.grants?.length === 0, 'revoked')
    // An explicit replacement invalidates the previous device and drops
    // undelivered content for it. Never transfer an inbox to a newly seen key.
    this.run("DELETE FROM contacts WHERE owner=? AND phase!='blocked'", route.author)
    this.run("UPDATE contacts SET expires=? WHERE owner=? AND phase='blocked'", route.expires, route.author)
    for (const table of ['inbox', 'stock']) {
      this.run('DELETE FROM ' + table + ' WHERE owner=?', route.author)
    }
    this.run('INSERT OR REPLACE INTO devices VALUES(?,?,?,?,?,?)',
      route.author, route.sequence, route.signature, route.expires, Number(route.enabled), JSON.stringify(route))
    if (route.enabled) this.stock(route, body.grants)
    return { enrolled: route.enabled }
  }

  stock(route, grants) {
    requireThat(Array.isArray(grants) && grants.length > 0 && grants.length <= limits.stock, 'invalid-stock')
    for (const grant of grants) {
      verifyGrant(grant, route)
      const fingerprint = digest(grant.keyPackage)
      const existing = this.get('SELECT key FROM stock WHERE fingerprint=?', fingerprint)
      if (existing) {
        requireThat(existing.key === grant.signature, 'package-reuse', 409)
        continue // retrying a replenishment must never re-enable a spent package
      }
      this.run('INSERT INTO stock VALUES(?,?,?,?,?,NULL)',
        route.author, grant.signature, fingerprint, JSON.stringify(grant), grant.expires)
    }
    const { n } = this.get('SELECT count(*) n FROM stock WHERE owner=? AND spent IS NULL', route.author)
    requireThat(n <= limits.stock, 'stock-full', 409)
    return { available: n }
  }

  own(op, route, body) {
    const owner = route.author
    if (op === 'stock') {
      fields(body, 'grants')
      return this.stock(route, body.grants)
    }
    if (op === 'fetch') {
      fields(body)
      const rows = this.db.prepare(`SELECT proof FROM inbox WHERE owner=? AND proof IS NOT NULL
        ORDER BY kind, rowid LIMIT ?`).all(owner, limits.mail + limits.requests)
      return { items: rows.map(row => JSON.parse(row.proof)) }
    }
    if (op === 'ack') {
      fields(body, 'peer', 'id')
      address(body.peer)
      id(body.id)
      // Keep the receipt and immutable body hash until the signed deadline.
      this.run('UPDATE inbox SET proof=NULL WHERE owner=? AND peer=? AND id=?', owner, body.peer, body.id)
      return { acknowledged: true }
    }
    if (op === 'expect') {
      fields(body, 'peer', 'thread', 'localKey', 'peerKey', 'expires')
      const peer = verifyRoute(body.peer, body.peer?.author)
      requireThat(peer.author !== owner, 'self')
      id(body.thread)
      signature(body.localKey)
      signature(body.peerKey)
      requireThat(Number.isSafeInteger(body.expires) && body.expires > now()
        && body.expires <= Math.min(route.expires, peer.expires), 'invalid-lifetime')
      let old = this.contact(owner, peer.author)
      if (old?.pin === peer.signature && ['reserved', 'pending'].includes(old.phase)) {
        // A stored request always wins. If both sides have only reserved a
        // package, both hosts use the same ASCII ordering of canonical IDs.
        // Only the owner's authenticated expect can yield its unused slot.
        requireThat(old.phase === 'reserved' && owner < peer.author, 'incoming-request', 409)
        this.run('DELETE FROM contacts WHERE owner=? AND peer=?', owner, peer.author)
        old = undefined
      }
      if (old) {
        requireThat(old.thread === body.thread && old.pin === peer.signature && old.localKey === body.localKey
          && old.peerKey === body.peerKey && ['outgoing', 'accepted'].includes(old.phase), 'conflicting-contact', 409)
      } else {
        this.checkCapacity(owner)
        this.run("INSERT INTO contacts VALUES(?,?,'outgoing',?,?,?,?,?)",
          owner, peer.author, body.thread, peer.signature, body.localKey, body.peerKey, body.expires)
      }
      return { ready: true }
    }
    if (op === 'decide') return this.decide(route, body)
    throw new MailError('unknown-action', 404)
  }

  contact(owner, peer) { return this.get('SELECT * FROM contacts WHERE owner=? AND peer=?', owner, peer) }

  checkCapacity(owner) {
    const { n } = this.get("SELECT count(*) n FROM contacts WHERE owner=? AND phase IN ('accepted','outgoing')", owner)
    requireThat(n < limits.contacts, 'contacts-full', 409)
  }

  decide(route, body) {
    fields(body, 'peer', 'thread', 'decision')
    const { peer, thread, decision } = body
    const owner = route.author
    address(peer)
    id(thread)
    requireThat(['accept', 'ignore', 'block', 'unblock'].includes(decision), 'unknown-decision')
    const previous = this.contact(owner, peer)
    if (!previous && decision === 'unblock') return { applied: true }
    requireThat(previous?.thread === thread, 'unknown-thread', 410)
    if (decision === 'unblock') {
      requireThat(previous.phase === 'blocked', 'not-blocked', 409)
      this.run('DELETE FROM contacts WHERE owner=? AND peer=?', owner, peer)
      return { applied: true }
    }
    const phase = { accept: 'accepted', ignore: 'ignored', block: 'blocked' }[decision]
    if (phase === previous.phase) return { applied: true }
    requireThat(previous.phase === 'pending' || decision === 'block', 'already-decided', 409)
    if (phase === 'accepted') {
      this.checkCapacity(owner)
      this.run('UPDATE inbox SET proof=NULL WHERE owner=? AND peer=? AND id=?', owner, peer, thread)
    } else this.run('UPDATE inbox SET proof=NULL WHERE owner=? AND peer=?', owner, peer)
    this.run('UPDATE contacts SET phase=?, expires=? WHERE owner=? AND peer=?',
      phase, phase === 'ignored' ? previous.expires : route.expires, owner, peer)
    return { applied: true }
  }

  submit(op, proof, body) {
    if (op === 'reserve') {
      fields(body, 'id', 'to', 'target', 'expires')
      verifyTarget(body, proof.route, proof.time)
    } else verifyDelivery(body, proof)
    const owner = body.to
    const target = this.route(owner)
    requireThat(target.signature === body.target && body.expires <= target.expires, 'wrong-target', 409)
    const peer = proof.route.author
    const contact = this.contact(owner, peer)
    if (op === 'reserve') return this.reserve(body, proof.route, contact)

    const hash = digest(JSON.stringify([proof.route.signature, proof.body]))
    const prior = this.get('SELECT hash FROM inbox WHERE owner=? AND peer=? AND id=?', owner, peer, body.id)
    if (prior) {
      requireThat(prior.hash === hash, 'conflicting-id', 409)
      return { accepted: true, duplicate: true }
    }
    requireThat(contact && contact.thread === body.thread && contact.pin === proof.route.signature
      && contact.localKey === body.recipientKey, 'no-permission', 403)
    requireThat(body.expires <= body.grant.expires, 'invalid-lifetime')
    if (body.kind === 'request') {
      requireThat(contact.phase === 'reserved' && body.expires === contact.expires, 'pending-request', 409)
      this.run("UPDATE contacts SET phase='pending',peerKey=? WHERE owner=? AND peer=?",
        body.grant.signature, owner, peer)
    } else {
      requireThat(['accepted', 'outgoing'].includes(contact.phase) && contact.peerKey === body.grant.signature,
        'no-permission', 403)
      const { queued, total } = this.get(`SELECT count(proof) queued, count(*) total
        FROM inbox WHERE owner=? AND kind='mail'`, owner)
      requireThat(queued < limits.mail && total < limits.receipts, 'mail-full', 429)
      if (contact.phase === 'outgoing') {
        this.run("UPDATE contacts SET phase='accepted' WHERE owner=? AND peer=?", owner, peer)
      }
    }
    this.run('INSERT INTO inbox VALUES(?,?,?,?,?,?,?)',
      owner, peer, body.id, body.kind, body.expires, hash, JSON.stringify(proof))
    return { accepted: true, duplicate: false }
  }

  reserve(body, route, contact) {
    const owner = body.to
    if (contact) {
      requireThat(contact.phase === 'reserved' && contact.thread === body.id
        && contact.pin === route.signature && body.expires === contact.expires, 'unavailable-request', 409)
      const same = this.get('SELECT grant FROM stock WHERE owner=? AND key=?', owner, contact.localKey)
      requireThat(same, 'expired', 410)
      return { grant: JSON.parse(same.grant) }
    }
    const { n } = this.get(`SELECT count(*) n FROM contacts
      WHERE owner=? AND phase IN ('reserved','pending')`, owner)
    requireThat(n < limits.requests, 'requests-full', 429)
    const { spent } = this.get('SELECT count(*) spent FROM stock WHERE owner=? AND spent>?',
      owner, now() - DAY)
    requireThat(spent < limits.requestsPerDay, 'request-rate', 429)
    const slot = this.get(`SELECT key,grant FROM stock
      WHERE owner=? AND spent IS NULL AND expires>=? ORDER BY expires,rowid LIMIT 1`, owner, body.expires)
    requireThat(slot, 'no-package', 429)
    // Commit the burn before returning the package, even for an abandoned reservation.
    this.run('UPDATE stock SET spent=? WHERE owner=? AND key=?', now(), owner, slot.key)
    this.run("INSERT INTO contacts VALUES(?,?,'reserved',?,?,?,NULL,?)",
      owner, route.author, body.id, route.signature, slot.key, body.expires)
    return { grant: JSON.parse(slot.grant) }
  }
}

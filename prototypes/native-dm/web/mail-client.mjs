// Seedit supplies a current-account reader, a signer and a PKC profile lookup.
// All device secrets, MLS sessions, outbox bodies and history stay in this origin.
import initialize, { step } from '../pkg/bitsocial_chat_m0.js'
import { discardPending, openDatabase, read, write } from './vault.mjs'
import { discover, post } from './mail-transport.mjs'
import {
  address, authenticate, decode, encode, now, requireThat, routeBytes, utf8,
  verifyDelivery, verifyGrant, verifyRoute, MailError, CLOCK_MARGIN, GRANT_LIFE,
  MAX_REQUEST_BYTES, RETENTION, limits,
} from './mail-protocol.mjs'

const ready = initialize()
const invoke = input => JSON.parse(step(JSON.stringify(input)))
const unfinished = entry => ['queued', 'retryable'].includes(entry.status)
const failure = error => error instanceof MailError ? error.message : 'invalid-packet'
const keyOf = (peer, id) => peer + '/' + id

function view(data) {
  return {
    route: data.route,
    contacts: Object.entries(data.contacts).map(([peer, { phase, thread, decision }]) => ({ peer, phase, thread, decision })),
    outbox: data.outbox.map(({ id, to, status, reason, attempts, expires, nextAttempt }) =>
      ({ id, to, status, reason, attempts, expires, nextAttempt })),
    history: data.history,
    pendingAcks: Object.keys(data.acks).length,
  }
}

function terminal(entry, reason) {
  entry.status = 'terminal'
  entry.reason = reason
  delete entry.text
  delete entry.body
  delete entry.nextAttempt
}

function expireRequests(data) {
  for (const [peer, contact] of Object.entries(data.contacts)) {
    if (contact.decision || !contact.expires || contact.expires > now()) continue
    if (contact.phase === 'pending') {
      data.history = data.history.filter(item => item.from !== peer || item.id !== contact.thread)
    }
    if (['pending', 'ignored'].includes(contact.phase)) delete data.contacts[peer]
  }
}

export function mailboxClient({ currentAuthor, isSelected, sign, lookup, allowedOrigins }) {
  const author = currentAuthor()
  address(author)
  const check = () => requireThat(currentAuthor() === author, 'account-changed')

  // An older app tab can change the selected account without notifying us.
  // Read the shared selection outside transactions, then check this tab again.
  const recheck = async () => {
    check()
    if (isSelected) {
      requireThat(await isSelected(), 'account-changed')
      check()
    }
  }

  // A tab always re-reads the latest committed snapshot under this lock.
  // Never hold an IndexedDB transaction open across a network request.
  async function access(operation, installing = false) {
    await ready
    return navigator.locks.request('bitsocial-chat/m1/' + author, async () => {
      await recheck()
      const db = await openDatabase('bitsocial-chat-m1-v1')
      try {
        check()
        const saved = await read(db, author)
        check()
        requireThat(installing || saved, 'no-device')
        if (saved) expireRequests(saved.data)
        const save = () => write(db, author, saved, recheck)
        const send = (origin, op, body) => post(saved, recheck, origin, op, body)
        const own = (op, body) => send(saved.data.route.origin, op, body)
        // Share profile reads within one batch only. Every new operation
        // rechecks the signed route, including retries of saved ciphertext.
        const profiles = new Map()
        const resolve = (peer, pin) => discover(address => {
          if (!profiles.has(address)) profiles.set(address, lookup(address))
          return profiles.get(address)
        }, peer, allowedOrigins, pin)
        const result = await operation({ saved, data: saved?.data, db, save, send, own, resolve })
        await recheck()
        return result
      } finally { db.close() }
    })
  }

  async function prekey(sequence) {
    const [state, bytes] = invoke({ op: 'prekey', author, sequence })
    check()
    const signature = encode(await sign(decode(bytes)))
    check()
    return invoke({ op: 'authorize', state, signature })[0]
  }

  async function makeStock(data, count) {
    requireThat(Number.isInteger(count) && count > 0 && count <= limits.stock, 'invalid-stock')
    const grants = []
    for (let i = 0; i < count; i++) {
      const state = await prekey(data.route.sequence)
      data.pool[state.local.signature] = state
      grants.push(state.local)
    }
    return grants
  }

  function install(origin, invitation, count, action) {
    return access(async ({ db, saved }) => {
      requireThat(allowedOrigins.includes(origin), 'untrusted-host')
      requireThat(action === 'enroll' ? !saved : !!saved, 'wrong-installation')
      requireThat(!saved || saved.data.route.origin === origin, 'wrong-host')
      const staging = 'pending/' + author
      let candidate = await read(db, author, staging)
      const firstEnrollment = action === 'enroll' && !candidate
      requireThat(!candidate || candidate.data.route.origin === origin, 'wrong-host')
      if (!candidate || candidate.data.route.expires <= now() || candidate.data.installing !== action) {
        const enabled = action !== 'revoke'
        const sequence = (candidate?.data.route.sequence ?? saved?.data.route.sequence ?? 0) + 1
        const pair = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])
        const device = encode(await crypto.subtle.exportKey('raw', pair.publicKey))
        const notBefore = now() - CLOCK_MARGIN
        const route = { version: 1, author, origin, sequence, device, notBefore, expires: notBefore + GRANT_LIFE, enabled }
        check()
        route.signature = encode(await sign(routeBytes(route)))
        verifyRoute(route, author, now(), true)
        const data = { route, installing: action, pool: {} }
        if (enabled) await makeStock(data, count)
        const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
        candidate = { key, signer: pair.privateKey, data }
        // Never overwrite the working device on a rejected enrollment. If the
        // response is lost, the exact new keys survive a browser restart.
        await write(db, staging, candidate, recheck)
      }
      const { data } = candidate
      verifyRoute(data.route, author, now(), true)
      const grants = Object.values(data.pool).map(state => state.local)
      let result
      try {
        result = await post(candidate, recheck, origin, 'enroll', { grants }, invitation)
      } catch (error) {
        // The host rejects a bad invitation before registering the device.
        // A retry can follow a lost receipt. Never discard an older candidate.
        if (firstEnrollment && error instanceof MailError && error.status === 403 && error.message === 'invitation-required') {
          await discardPending(db, author, check)
        }
        throw error
      }
      requireThat(result.enrolled === data.route.enabled, 'enrollment-failed')
      const blocked = Object.entries(saved?.data.contacts ?? {}).filter(([, c]) => c.phase === 'blocked')
      data.contacts = Object.fromEntries(blocked)
      data.pins = {}
      data.seen = {}
      data.acks = {}
      data.history = saved?.data.history ?? []
      data.outbox = saved?.data.outbox ?? []
      for (const entry of data.outbox.filter(unfinished)) terminal(entry, 'device-changed')
      delete data.installing
      await write(db, author, candidate, recheck, staging)
      return data.route
    }, true)
  }

  async function uploadStock({ data, save, own }, count) {
    if (!data.replenishing) {
      data.replenishing = await makeStock(data, count)
      await save()
    }
    let result
    try {
      result = await own('stock', { grants: data.replenishing })
    } catch (error) {
      if (error instanceof MailError && error.message === 'stock-full') {
        // A definitive rejection rolls back this entire upload. Ambiguous
        // network failures keep the same keys for the next attempt.
        for (const grant of data.replenishing) delete data.pool[grant.signature]
        delete data.replenishing
        await save()
      }
      throw error
    }
    delete data.replenishing
    await save()
    return result
  }

  function refill(count) {
    return access(session => {
      verifyRoute(session.data.route, author)
      return uploadStock(session, count)
    })
  }

  function queue(to, text) {
    return access(async ({ data, save }) => {
      address(to)
      requireThat(to !== author, 'self')
      verifyRoute(data.route, author)
      const contact = data.contacts[to]
      requireThat(!contact || (contact.phase === 'accepted' && !contact.decision), 'cannot-send')
      const max = contact ? 4096 : MAX_REQUEST_BYTES
      requireThat(typeof text === 'string' && text.length > 0 && text.isWellFormed()
        && utf8.encode(text).length <= max, 'text-size', 413)
      requireThat(data.outbox.filter(unfinished).length < 128, 'outbox-full')
      const id = crypto.randomUUID()
      const expires = Math.min(now() + RETENTION, data.route.expires, contact?.route.expires ?? Infinity)
      requireThat(expires > now(), 'expired', 410)
      if (!contact) {
        data.contacts[to] = { phase: 'outgoing', thread: id, state: await prekey(data.route.sequence) }
      }
      // Queue while completely offline. No authorization, delivery or lookup
      // request leaves the browser until the user or a reconnect calls flush.
      data.outbox.push({ id, to, text, expires, status: 'queued', attempts: 0 })
      data.history.push({ from: author, to, id, text })
      await save()
      return id
    })
  }

  async function deliver({ data, save, send, own, resolve }, entry) {
    const { id, to } = entry
    const contact = data.contacts[to]
    requireThat(now() < entry.expires, 'expired', 410)
    verifyRoute(data.route, author)
    requireThat(contact && !contact.decision && ['outgoing', 'accepted'].includes(contact.phase), 'cannot-send')
    const route = await resolve(to, data.pins[to])
    const request = id === contact.thread
    if (!entry.body) {
      if (request) {
        if (!contact.route) {
          contact.route = route
          data.pins[to] = route.signature
          entry.expires = Math.min(entry.expires, route.expires)
          await save()
        }
        const { grant } = await send(route.origin, 'reserve', { id, to, target: route.signature, expires: entry.expires })
        verifyGrant(grant, route)
        requireThat(grant.expires >= entry.expires, 'short-package')
        contact.grant = grant
      }
      const [state, packet] = invoke({ op: 'send', expected: to, peer: contact.grant, state: contact.state, text: entry.text })
      entry.body = {
        id, to, target: route.signature, expires: entry.expires, thread: contact.thread,
        kind: request ? 'request' : 'mail', grant: state.local, recipientKey: contact.grant.signature, packet,
      }
      contact.state = state
      delete entry.text
      // Atomically advance MLS and store the exact bytes for every future retry.
      await save()
    }
    if (request) {
      // Permit a reply from this peer only, before they can receive the request.
      try {
        await own('expect', {
          peer: route, thread: id, localKey: entry.body.grant.signature,
          peerKey: contact.grant.signature, expires: Math.min(route.expires, data.route.expires),
        })
      } catch (error) {
        // Only our own host can report a crossed reservation. Keep the local
        // draft as unsent and require consent for the incoming request.
        if (error instanceof MailError && error.message === 'incoming-request') delete data.contacts[to]
        throw error
      }
    }
    const result = await send(route.origin, 'put', entry.body)
    requireThat(result.accepted === true, 'bad-receipt', 502)
    entry.status = 'accepted'
    delete entry.body
    delete entry.reason
    delete entry.nextAttempt
  }

  function flush({ force = false } = {}) {
    return access(async session => {
      const { data, save } = session
      const waiting = new Set()
      for (const entry of data.outbox.filter(unfinished)) {
        if (waiting.has(entry.to)) continue
        if (!force && entry.nextAttempt > now() && entry.expires > now()) {
          waiting.add(entry.to)
          continue
        }
        entry.attempts++
        try {
          await deliver(session, entry)
        } catch (error) {
          // A storage error must abort this whole operation. Retrying from the
          // last committed state is safe even if a remote write succeeded.
          if (!(error instanceof MailError)) throw error
          if (error.retryable && now() < entry.expires) {
            entry.status = 'retryable'
            entry.reason = failure(error)
            entry.nextAttempt = Math.min(entry.expires, now() + Math.min(300, 2 ** Math.min(9, entry.attempts)))
            waiting.add(entry.to)
          } else {
            const contact = data.contacts[entry.to]
            // Before a first encrypted envelope exists, nobody could have
            // received it. A later fresh attempt may use a new request ID.
            if (!entry.body && contact?.phase === 'outgoing' && contact.thread === entry.id) {
              delete data.contacts[entry.to]
            }
            terminal(entry, error.retryable ? 'expired' : failure(error))
          }
        }
        await save()
      }
      return view(data).outbox
    })
  }

  async function openItem(data, proof, resolve) {
    const body = await authenticate(data.route.origin, 'put', proof, true)
    verifyDelivery(body, proof)
    requireThat(body.to === author && body.target === data.route.signature && body.expires <= data.route.expires, 'wrong-target')
    const peer = proof.route.author
    requireThat(!data.pins[peer] || data.pins[peer] === proof.route.signature, 'device-changed')
    const key = keyOf(peer, body.id)
    if (data.seen[key]) return
    const contact = data.contacts[peer]
    const request = body.kind === 'request'
    const unsent = request && contact?.phase === 'outgoing' && data.outbox.find(entry =>
      entry.id === contact.thread && unfinished(entry) && !entry.body)
    if (request) requireThat(!contact || unsent, 'conflicting-contact')
    else requireThat(contact && ['accepted', 'outgoing'].includes(contact.phase) && !contact.decision
      && contact.thread === body.thread && contact.route?.signature === proof.route.signature
      && contact.grant?.signature === body.grant.signature, 'wrong-contact')
    const state = request ? data.pool[body.recipientKey] : contact.state
    requireThat(state?.local.signature === body.recipientKey, 'wrong-key')
    await resolve(peer, proof.route.signature)
    const [next, text] = invoke({ op: 'receive', expected: peer, peer: body.grant, state, packet: body.packet })
    requireThat(!request || utf8.encode(text).length <= MAX_REQUEST_BYTES, 'text-size')
    if (unsent) terminal(unsent, 'incoming-request')
    if (request) delete data.pool[body.recipientKey]
    data.pins[peer] = proof.route.signature
    data.contacts[peer] = {
      route: proof.route, grant: body.grant, phase: request ? 'pending' : 'accepted',
      thread: body.thread, state: next, expires: body.expires,
    }
    data.history.push({ from: peer, to: author, id: body.id, text })
    data.seen[key] = body.expires
    data.acks[key] = { peer, id: body.id }
  }

  function pull({ replenishTo = 0 } = {}) {
    return access(async ({ data, save, own, resolve }) => {
      verifyRoute(data.route, author)
      requireThat(Number.isInteger(replenishTo) && replenishTo >= 0 && replenishTo <= limits.stock, 'invalid-stock')
      const { items } = await own('fetch', {})
      requireThat(Array.isArray(items) && items.length <= limits.mail + limits.requests, 'bad-inbox')
      const rejected = []
      for (const proof of items) {
        try {
          await openItem(data, proof, resolve)
        } catch (error) {
          // A bad or temporarily unverifiable request cannot stall other mail.
          rejected.push(failure(error))
          continue
        }
        // Never acknowledge anything until history, the consumed MLS keys and
        // the deduplication marker have committed together.
        await save()
      }
      for (const [key, ack] of Object.entries(data.acks)) {
        if (data.seen[key] > now()) {
          try {
            const result = await own('ack', ack)
            requireThat(result.acknowledged, 'bad-ack', 502)
          } catch (error) {
            if (!(error instanceof MailError) || !error.retryable) throw error
            break
          }
        }
        delete data.acks[key]
      }
      for (const [key, expires] of Object.entries(data.seen)) if (expires <= now()) delete data.seen[key]
      await save()
      // Check persisted state under the same lock as the pull. A preceding
      // tab may have committed the request or lost the upload receipt.
      if (replenishTo) {
        const missing = replenishTo - Object.keys(data.pool).length
        if (data.replenishing || missing > 0) await uploadStock({ data, save, own }, missing)
      }
      return { ...view(data), rejected }
    })
  }

  function decide(peer, decision) {
    return access(async ({ data, save, own }) => {
      address(peer)
      const contact = data.contacts[peer]
      const allowed = { accept: ['pending'], ignore: ['pending'], block: ['pending', 'accepted', 'outgoing'], unblock: ['blocked'] }
      requireThat(contact && Object.hasOwn(allowed, decision) && allowed[decision].includes(contact.phase)
        && (!contact.decision || contact.decision === decision), 'invalid-decision')
      contact.decision = decision
      await save()
      let result
      try {
        result = await own('decide', { peer, thread: contact.thread, decision })
      } catch (error) {
        // A lost response leaves the same decision pending for idempotent
        // retry. A definite refusal must not trap the user in that decision.
        if (error instanceof MailError && !error.retryable) {
          delete contact.decision
          expireRequests(data)
          await save()
        }
        throw error
      }
      requireThat(result.applied === true, 'bad-decision', 502)
      delete contact.decision
      if (decision === 'unblock') delete data.contacts[peer]
      else if (decision === 'accept') contact.phase = 'accepted'
      else {
        if (contact.phase === 'pending') data.history = data.history.filter(item => item.from !== peer)
        for (const entry of data.outbox) if (entry.to === peer && unfinished(entry)) terminal(entry, 'cannot-send')
        data.contacts[peer] = {
          phase: decision === 'ignore' ? 'ignored' : 'blocked', thread: contact.thread, expires: contact.expires,
        }
      }
      await save()
      return view(data)
    })
  }

  return {
    enroll: (origin, invitation, count = 4) => install(origin, invitation, count, 'enroll'),
    replace: (origin, invitation, count = 4) => install(origin, invitation, count, 'replace'),
    revoke: (origin, invitation) => install(origin, invitation, 0, 'revoke'),
    refill, queue, flush, pull, decide,
    status: () => access(({ data }) => view(data)),
  }
}

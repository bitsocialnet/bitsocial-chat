// Service tests deliberately bypass the friendly client. Use throwaway Ed25519
// identities here. The separate m1 test exercises Seedit's actual identities.
import assert from 'node:assert/strict'
import test from 'node:test'
import { base58btc } from '../target/seedit/node_modules/multiformats/dist/src/bases/base58.js'
import { serve } from '../mailbox/server.mjs'
import { step } from '../pkg/bitsocial_chat_m0.js'
import { discover } from '../web/mail-transport.mjs'
import { decode, encode, prove, now, routeBytes, limits, MAX_BODY, GRANT_LIFE, RETENTION, DAY } from '../web/mail-protocol.mjs'

const uuid = () => crypto.randomUUID()
const invoke = input => JSON.parse(step(JSON.stringify(input)))
const pair = () => crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])
const raw = async key => new Uint8Array(await crypto.subtle.exportKey('raw', key.publicKey))
const sign = async (key, bytes) => encode(await crypto.subtle.sign('Ed25519', key.privateKey, bytes))

test('a stalled profile lookup is retryable and releases the operation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = discover(() => new Promise(() => {}), 'unused', [])
  t.mock.timers.tick(10_000)
  await assert.rejects(pending, error => error.message === 'profile-unavailable' && error.retryable)
})

async function identity(origin, owner, sequence = 1, enabled = true) {
  owner ??= await pair()
  const author = base58btc.encode(Uint8Array.from([0, 36, 8, 1, 18, 32, ...await raw(owner)])).slice(1)
  const key = await pair()
  const device = encode(await raw(key))
  const notBefore = now() - 30
  const route = { version: 1, author, origin, sequence, device, notBefore, expires: notBefore + GRANT_LIFE, enabled }
  route.signature = await sign(owner, routeBytes(route))
  async function create() {
    const [state, bytes] = invoke({ op: 'prekey', author, sequence })
    return invoke({ op: 'authorize', state, signature: await sign(owner, decode(bytes)) })[0]
  }
  return {
    owner, author, route, create,
    proof: (op, body, target = origin) => prove(key.privateKey, route, target, op, body),
  }
}

async function setup(t, count = 2) {
  const registration = uuid()
  const host = await serve({ filename: ':memory:', registration })
  t.after(() => host.close())
  const { origin } = host
  const recipient = await identity(origin)
  const states = await Promise.all(Array.from({ length: count }, recipient.create))
  const grants = states.map(state => state.local)
  async function post(op, proof, status = 200, token = registration) {
    const response = await fetch(origin + '/m1/' + op, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify(await proof),
    })
    const body = await response.json()
    assert.equal(response.status, status, body.error ?? op)
    return body
  }
  const own = (op, body = {}, status) => post(op, recipient.proof(op, body), status)
  const submit = (sender, op, body, status) => post(op, sender.proof(op, body, origin), status, '')
  const target = () => ({ id: uuid(), to: recipient.author, target: recipient.route.signature, expires: now() + RETENTION })
  const stranger = () => identity('https://sender.invalid')
  await own('enroll', { grants })
  return { origin, post, own, submit, recipient, grants, target, stranger }
}

test('device management, invitation, signed discovery, operation binding and replay protection', async t => {
  const { post, own, origin, recipient, grants, stranger } = await setup(t)
  const { route, author } = recipient
  const profile = { address: author, anchor: { publicKey: author }, roles: { [author]: { role: 'owner' } },
    suggested: { uiType: 'author', bitsocialChat: route } }
  const resolve = (data, pin) => discover(async () => data, author, [origin], pin)
  assert.deepEqual(await resolve(profile), route)
  await assert.rejects(resolve({ ...profile, anchor: {} }), /wrong-profile/)
  await assert.rejects(resolve({ ...profile, suggested: { uiType: 'author' } }), /missing-route/)
  const substitute = { ...route, origin: 'https://other.invalid' }
  await assert.rejects(resolve({ ...profile, suggested: { ...profile.suggested, bitsocialChat: substitute } }), /owner-signature/)
  await assert.rejects(discover(async () => { throw Error() }, author, [origin]), /profile-unavailable/)
  await assert.rejects(resolve(profile, grants[0].signature), /device-changed/)
  const proof = await recipient.proof('fetch', {})
  await post('fetch', proof)
  assert.equal((await post('fetch', proof, 409)).error, 'replayed-proof')
  await post('ack', proof, 403)
  await post('fetch', { ...proof, body: '{"extra":true}' }, 403)
  await post('fetch', { ...proof, route: { ...route, sequence: 99 } }, 403)
  await post('fetch', recipient.proof('fetch', {}, 'https://other.invalid'), 403)
  await post('fetch', {}, 400)
  await post('fetch', (await stranger()).proof('fetch', {}, origin), 403)
  await post('put', { padding: 'x'.repeat(MAX_BODY) }, 413)
  const replacement = await identity(origin, recipient.owner, 2)
  const replacementStock = { grants: [(await replacement.create()).local] }
  const enrollment = await replacement.proof('enroll', replacementStock)
  await post('enroll', enrollment, 403, uuid())
  await own('fetch')
  await post('enroll', enrollment)
  await own('fetch', {}, 403)
  await own('enroll', { grants }, 409)
  await post('enroll', replacement.proof('enroll', replacementStock))
  const disabled = await identity(origin, recipient.owner, 3, false)
  await post('enroll', disabled.proof('enroll', { grants: [] }))
  await post('fetch', replacement.proof('fetch', {}), 404)
  await post('enroll', replacement.proof('enroll', replacementStock), 409)
  assert.equal((await fetch(origin + '/m1/route/' + author)).status, 404)
})

test('one-use reservations, abandonment, replenishment and limits across fresh identities', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { own, submit, target, grants, recipient, stranger } = await setup(t)
  const [a, b, c] = await Promise.all([stranger(), stranger(), stranger()])
  const initial = target()
  const reserve = (peer, body, status) => submit(peer, 'reserve', body, status)
  const [one, repeated, two] = await Promise.all([reserve(a, initial), reserve(a, initial), reserve(b, target())])
  assert.deepEqual(one, repeated)
  assert.notEqual(one.grant.keyPackage, two.grant.keyPackage)
  await reserve(a, target(), 409)
  assert.equal((await reserve(c, target(), 429)).error, 'requests-full')
  assert.equal((await own('stock', { grants })).available, 0)
  t.mock.timers.tick((RETENTION + 1) * 1000)
  await reserve(a, initial, 410)
  assert.equal((await reserve(c, target(), 429)).error, 'no-package')
  const more = await Promise.all(Array.from({ length: limits.requestsPerDay + 1 }, recipient.create))
  await own('stock', { grants: more.map(state => state.local) })
  for (let i = 0; i < limits.requestsPerDay; i++) {
    await reserve(await stranger(), { ...target(), expires: now() + 1 })
    t.mock.timers.tick(2000)
  }
  assert.equal((await reserve(c, target(), 429)).error, 'request-rate')
  t.mock.timers.tick(DAY * 1000)
  await reserve(c, target())
})

test('a submitted request never grants permission to follow up, replace a receipt or bypass a block', async t => {
  const { own, submit, target, stranger } = await setup(t)
  const sender = await stranger()
  const envelope = target()
  const put = (body, status) => submit(sender, 'put', body, status)
  const { grant } = await submit(sender, 'reserve', envelope)
  const peer = sender.author
  const thread = envelope.id
  let state = await sender.create()
  const build = (id, text) => {
    const [next, packet] = invoke({ op: 'send', expected: envelope.to, peer: grant, state, text })
    state = next
    return { ...envelope, id, thread, grant: state.local, recipientKey: grant.signature,
      kind: thread === id ? 'request' : 'mail', packet }
  }
  const request = build(thread, 'x'.repeat(1024))
  const extra = build(uuid(), 'no second request')
  await put({ ...request, text: 'extra plaintext property' }, 400)
  await put({ ...request, recipientKey: request.grant.signature }, 403)
  await put({ ...request, packet: { ...request.packet, message: encode(new Uint8Array(1501)) } }, 413)
  await put({ ...request, grant: grant }, 403)
  await put({ ...request, target: request.grant.signature }, 409)
  await put(extra, 403)
  assert.equal((await put(request)).duplicate, false)
  await submit(sender, 'reserve', target(), 409)
  await put(extra, 403)
  const [delivery] = (await own('fetch')).items
  assert.deepEqual(JSON.parse(delivery.body), request)
  await own('ack', { peer, id: thread })
  assert.equal((await put(request)).duplicate, true)
  assert.equal((await own('fetch')).items.length, 0)
  await put({ ...request, expires: request.expires - 1 }, 409)
  await put(extra, 403)
  const decide = decision => own('decide', { peer, thread, decision })
  await decide('accept')
  await decide('accept')
  await put(extra)
  const messages = Array.from({ length: limits.mail }, () => build(uuid(), 'y'.repeat(4096)))
  for (const body of messages.slice(1)) await put(body)
  assert.equal((await put(messages[0], 429)).error, 'mail-full')
  assert.equal((await own('fetch')).items.length, limits.mail)
  await own('ack', { peer, id: extra.id })
  await put(messages[0])
  await decide('block')
  assert.equal((await own('fetch')).items.length, 0)
  await put(build(uuid(), 'blocked'), 403)
  await submit(sender, 'reserve', target(), 409)
  await decide('unblock')
  await put(build(uuid(), 'old conversation'), 403)
  await submit(sender, 'reserve', target())
})

// The same wire validation runs before the mailbox writes and before the
// recipient uses a stored packet. Owner keys never go to the mailbox.
import { verify_owner, verify_package } from '../pkg/bitsocial_chat_m0.js'

export const DAY = 86400
export const RETENTION = 4 * DAY
export const GRANT_LIFE = 14 * DAY
export const CLOCK_MARGIN = 30
export const MAX_BODY = 24 * 1024
export const MAX_REQUEST_BYTES = 1024
// Separate unsolicited work (including reservations) from accepted mail.
export const limits = Object.freeze({ requests: 2, mail: 16, receipts: 1024, stock: 12, contacts: 64, requestsPerDay: 8 })
export const now = () => Math.floor(Date.now() / 1000)
export const utf8 = new TextEncoder()
export const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
export const decode = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))

export class MailError extends Error {
  constructor(code, status = 400) {
    super(code)
    this.status = status
    this.retryable = [408, 429].includes(status) || status >= 500
  }
}

export function requireThat(condition, code, status) {
  if (!condition) throw new MailError(code, status)
}

export function fields(value, ...names) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value, k)), 'invalid-fields')
}

export function address(value) {
  requireThat(typeof value === 'string' && /^12D3KooW[1-9A-HJ-NP-Za-km-z]{44}$/.test(value), 'invalid-author')
}

export function id(value) {
  requireThat(typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value), 'invalid-id')
}

function binary(value, length) {
  requireThat(typeof value === 'string' && value.length <= length * 2 && /^[a-zA-Z0-9_-]+$/.test(value)
    && value.length % 4 !== 1, 'invalid-encoding')
  const bytes = decode(value)
  requireThat(encode(bytes) === value, 'invalid-encoding')
  return bytes
}

export function signature(value) {
  const bytes = binary(value, 64)
  requireThat(bytes.length === 64, 'invalid-signature')
  return bytes
}

export function endpoint(value) {
  let url
  try { url = new URL(value) } catch { throw new MailError('invalid-endpoint') }
  requireThat(value === url.origin && value.length <= 256
    && (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')), 'invalid-endpoint')
}

// The PKC profile publisher may reorder object properties. Sign an explicit
// tuple so the device, route, generation and validity cannot be substituted.
export function routeBytes(route) {
  return utf8.encode(JSON.stringify(['bitsocial-chat/m1/route', route.version, route.author,
    route.origin, route.sequence, route.device, route.notBefore, route.expires, route.enabled]))
}

export function verifyRoute(route, expected, time = now(), allowRevocation = false) {
  fields(route, 'version', 'author', 'origin', 'sequence', 'device', 'notBefore', 'expires', 'enabled', 'signature')
  address(expected)
  endpoint(route.origin)
  requireThat(route.author === expected && route.version === 1 && typeof route.enabled === 'boolean'
    && Number.isSafeInteger(route.sequence) && route.sequence > 0 && route.sequence <= 0xffffffff, 'wrong-route')
  requireThat(binary(route.device, 32).length === 32, 'invalid-device')
  requireThat(Number.isSafeInteger(route.notBefore) && Number.isSafeInteger(route.expires)
    && route.notBefore > 0 && route.notBefore <= time && time < route.expires
    && route.expires - route.notBefore <= GRANT_LIFE, 'stale-route', 410)
  requireThat(verify_owner(expected, routeBytes(route), signature(route.signature)), 'owner-signature', 403)
  requireThat(route.enabled || allowRevocation, 'revoked', 410)
  return route
}

export function verifyGrant(grant, route) {
  requireThat(grant?.sequence === route.sequence && grant.version === 2
    && verify_package(route.author, JSON.stringify(grant)), 'invalid-package', 403)
  return grant
}

// Every attempt has a fresh proof, even when its durable body and message ID
// are identical. Store the exact body bytes (JSON string), never re-sort them.
function commandBytes(origin, op, proof) {
  return utf8.encode(JSON.stringify(['bitsocial-chat/m1/action', origin, op, proof.route.signature,
    proof.time, proof.nonce, proof.body]))
}

export async function prove(privateKey, route, origin, op, body) {
  const proof = { route, time: now(), nonce: crypto.randomUUID(), body: JSON.stringify(body) }
  proof.signature = encode(await crypto.subtle.sign('Ed25519', privateKey, commandBytes(origin, op, proof)))
  return proof
}

export async function authenticate(origin, op, proof, stored = false) {
  fields(proof, 'route', 'nonce', 'time', 'body', 'signature')
  const route = verifyRoute(proof.route, proof.route?.author, now(), op === 'enroll')
  id(proof.nonce)
  requireThat(typeof proof.body === 'string' && proof.body.length <= MAX_BODY, 'invalid-body')
  requireThat(Number.isSafeInteger(proof.time) && proof.time >= route.notBefore && proof.time < route.expires
    && (stored || Math.abs(now() - proof.time) <= CLOCK_MARGIN), 'stale-proof', 403)
  const key = await crypto.subtle.importKey('raw', decode(route.device), 'Ed25519', false, ['verify'])
  const valid = await crypto.subtle.verify('Ed25519', key, signature(proof.signature), commandBytes(origin, op, proof))
  requireThat(valid, 'device-signature', 403)
  try { return JSON.parse(proof.body) } catch { throw new MailError('invalid-body') }
}

export function verifyTarget(body, route, time) {
  id(body.id)
  address(body.to)
  signature(body.target)
  requireThat(body.to !== route.author && Number.isSafeInteger(body.expires)
    && body.expires <= time + RETENTION && body.expires <= route.expires, 'invalid-lifetime')
  requireThat(now() < body.expires, 'expired', 410)
}

function frame(value, type, limit) {
  const bytes = binary(value, limit)
  requireThat(bytes.length <= limit, 'too-large', 413)
  requireThat(bytes.length > 32 && bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === type,
    'invalid-mls-frame')
}

export function verifyDelivery(body, proof) {
  fields(body, 'id', 'to', 'target', 'expires', 'kind', 'thread', 'grant', 'recipientKey', 'packet')
  verifyTarget(body, proof.route, proof.time)
  id(body.thread)
  signature(body.recipientKey)
  const request = body.kind === 'request'
  requireThat((request && body.thread === body.id) || (body.kind === 'mail' && body.thread !== body.id), 'invalid-kind')
  verifyGrant(body.grant, proof.route)
  if (request) {
    fields(body.packet, 'version', 'message', 'welcome')
    frame(body.packet.welcome, 3, 4096)
  } else {
    fields(body.packet, 'version', 'message')
  }
  requireThat(body.packet.version === 1, 'invalid-version')
  frame(body.packet.message, 2, request ? 1500 : 4608)
}

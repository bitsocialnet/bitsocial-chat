// One private SQLite file per host. Never serve this directory as static files.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { initSync } from '../pkg/bitsocial_chat_m0.js'
import { authenticate, endpoint, requireThat, MailError, MAX_BODY, now } from '../web/mail-protocol.mjs'
import { MailStore } from './store.mjs'

initSync({ module: readFileSync(new URL('../pkg/bitsocial_chat_m0_bg.wasm', import.meta.url)) })
const operations = new Set(['enroll', 'stock', 'fetch', 'ack', 'decide', 'expect', 'reserve', 'put'])

async function readProof(request) {
  requireThat(request.headers['content-type'] === 'application/json', 'content-type', 415)
  requireThat(Number(request.headers['content-length'] || 0) <= MAX_BODY, 'too-large', 413)
  let length = 0
  const chunks = []
  for await (const chunk of request) {
    length += chunk.length
    requireThat(length <= MAX_BODY, 'too-large', 413)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch { throw new MailError('malformed') }
}

export async function serve({ filename, registration, port = 0, publicOrigin, appOrigin }) {
  requireThat(typeof registration === 'string' && /^[a-zA-Z0-9_-]{32,128}$/.test(registration), 'invalid-registration-token')
  if (publicOrigin) endpoint(publicOrigin)
  if (appOrigin) endpoint(appOrigin)
  const expected = Buffer.from('Bearer ' + registration)
  const store = new MailStore(filename)
  let origin, windowStart = now(), arrivals = 0
  async function handle(request) {
    if (request.headers.origin) requireThat(request.headers.origin === appOrigin, 'origin', 403)
    if (request.method === 'OPTIONS') return {}
    if (now() - windowStart >= 60) { arrivals = 0; windowStart = now() }
    // A coarse host CPU/storage ceiling in addition to the persistent per-inbox budgets.
    requireThat(++arrivals <= 1800, 'host-busy', 429)
    const [, version, op, owner] = request.url.split('/')
    requireThat(version === 'm1', 'unknown-path', 404)
    if (request.method === 'GET' && op === 'route' && request.url === '/m1/route/' + owner) {
      return { route: store.route(owner) }
    }
    requireThat(request.method === 'POST' && operations.has(op) && request.url === '/m1/' + op, 'unknown-path', 404)
    if (op === 'enroll') {
      const provided = Buffer.from(request.headers.authorization || '')
      requireThat(provided.length === expected.length && timingSafeEqual(provided, expected), 'invitation-required', 403)
    }
    const proof = await readProof(request)
    const body = await authenticate(origin, op, proof)
    return store.execute(op, proof, body, origin)
  }
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 8_000, maxHeaderSize: 4096 }, async (request, response) => {
    response.setHeader('content-type', 'application/json')
    response.setHeader('cache-control', 'no-store')
    response.setHeader('x-content-type-options', 'nosniff')
    if (appOrigin) {
      response.setHeader('access-control-allow-origin', appOrigin)
      response.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
      response.setHeader('access-control-allow-headers', 'content-type, authorization')
    }
    try {
      response.end(JSON.stringify(await handle(request)))
    } catch (error) {
      const known = error instanceof MailError
      response.statusCode = known ? error.status : 500
      response.end(JSON.stringify({ error: known ? error.message : 'mailbox-error' }))
    }
  })
  server.maxConnections = 64
  try {
    store.prune()
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    origin = publicOrigin || 'http://127.0.0.1:' + server.address().port
  } catch (error) {
    store.close()
    throw error
  }
  const timer = setInterval(() => store.prune(), 60_000).unref()
  return {
    origin,
    async close() {
      clearInterval(timer)
      const done = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await done
      store.close()
    },
  }
}

if (import.meta.main) {
  process.umask(0o077)
  const host = await serve({
    filename: process.env.M1_DB || 'mailbox.sqlite',
    registration: process.env.M1_TOKEN,
    port: Number(process.env.M1_PORT || 8787),
    publicOrigin: process.env.M1_ORIGIN,
    appOrigin: process.env.M1_APP_ORIGIN,
  })
  console.log('Private test mailbox listening for', host.origin)
  process.once('SIGINT', () => host.close())
  process.once('SIGTERM', () => host.close())
}

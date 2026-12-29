import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { launch } from '../scripts/browser.mjs'
import { connect, showEditor } from '../scripts/seedit.mjs'

const first = 'A private first message 🐝 / ' + crypto.randomUUID()
const reply = 'A reply after restart / ' + crypto.randomUUID()

// The disposable transport has only the serialized packet.
function relay(packet) {
  return JSON.parse(JSON.stringify(packet))
}

// The test driver separately inspects the wire and both endpoints.
function assertCiphertext(packet, secrets) {
  const keys = packet.welcome ? ['message', 'version', 'welcome'] : ['message', 'version']
  assert.deepEqual(Object.keys(packet).sort(), keys)
  assert.equal(packet.version, 1)
  const wire = JSON.stringify(packet)
  for (const field of keys.filter(k => k !== 'version')) {
    assert.match(packet[field], /^[a-zA-Z0-9_-]+$/)
    const bytes = Buffer.from(packet[field], 'base64url')
    assert.equal(bytes.readUInt16BE(0), 1)
    assert.equal(bytes.readUInt16BE(2), field === 'welcome' ? 3 : 2)
    for (const secret of secrets) {
      assert(!bytes.includes(Buffer.from(secret)) && !wire.includes(secret), 'unexpected cleartext in transport')
    }
  }
}

function alter(encoded) {
  const bytes = Buffer.from(encoded, 'base64url')
  bytes[bytes.length - 1] ^= 1
  return bytes.toString('base64url')
}

class Browser {
  constructor(profile, engine) {
    this.engine = engine
    this.profile = profile
  }

  async start() {
    this.context = await launch(this.profile, this.engine)
    this.page = this.context.pages()[0]
    const { author, loadMs } = await connect(this.page)
    if (this.author) assert.equal(this.author, author, 'Seedit identity changed on restart')
    this.author = author
    assert.match(author, /^12D3KooW/)
    return loadMs
  }

  async enroll() {
    this.record = await this.page.evaluate(() => window.m0.enroll(2))
    assert.equal(this.record.author, this.author)
    assert.equal(this.record.sequence, 2)
    assert.equal(this.record.signature.length, 86)
  }

  async close() {
    await this.context?.close()
    this.context = undefined
  }

  async checkHistory(entries) {
    const { record, history } = await this.page.evaluate(async () => ({
      record: await window.m0.current.record(),
      history: await window.m0.current.history(),
    }))
    assert.deepEqual(record, this.record, 'device changed on restart')
    assert.deepEqual(history, entries)
  }

  async checkStorage() {
    const sealed = await this.page.evaluate(async ({ author, texts }) => {
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('bitsocial-chat-m0-v1')
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      try {
        const saved = await new Promise((resolve, reject) => {
          const req = db.transaction('devices').objectStore('devices').get(author)
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
        return Object.keys(saved).sort().join() === 'iv,key,sealed'
          && saved.key.extractable === false && saved.key.algorithm.name === 'AES-GCM'
          && saved.iv.length === 12 && saved.sealed.byteLength > 0
          && texts.every(text => !new TextDecoder().decode(saved.sealed).includes(text))
      } finally {
        db.close()
      }
    }, { author: this.author, texts: [first, reply] })
    assert(sealed, 'private snapshot must be sealed before saving')
  }

  send(to, text, peer = to.record) {
    return this.page.evaluate(
      args => window.m0.current.send(args.expected, args.peer, args.text),
      { expected: to.author, peer, text }
    )
  }

  receive(from, packet, peer = from.record) {
    return this.page.evaluate(
      args => window.m0.current.receive(args.expected, args.peer, args.packet),
      { expected: from.author, peer, packet }
    )
  }
}

test('real Seedit signers authorize an isolated, restartable conversation', { timeout: 180_000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'bitsocial-m0-'))
  const engine = process.env.M0_BROWSER ?? 'chromium'
  const people = ['alice', 'bob', 'outsider'].map(name =>
    new Browser(path.join(root, name), name === 'bob' ? process.env.M0_PEER_BROWSER ?? engine : engine)
  )
  const [a, b, outsider] = people
  t.after(async () => {
    await Promise.all(people.map(person => person.close()))
    await rm(root, { recursive: true, force: true })
  })
  const loads = []
  for (const person of people) {
    loads.push(await person.start())
    await person.enroll()
  }
  assert.equal(new Set(people.map(p => p.author)).size, 3)
  t.diagnostic([a, b].map(p => p.engine + ' ' + p.context.browser().version()).join(' ↔ ') + ', three independent Seedit-generated authors')
  const secrets = [first, reply, ...people.map(p => p.author)]
  const older = await a.page.evaluate(() => window.m0.alternate(1))
  const conflict = await a.page.evaluate(() => window.m0.alternate(2))
  const expired = await a.page.evaluate(() => window.m0.alternate(3, -86_500))
  const future = await a.page.evaluate(() => window.m0.alternate(3, 3600))
  await assert.rejects(a.send(b, first, outsider.record), /wrong author/)
  await assert.rejects(a.send(b, first, { ...b.record, signature: outsider.record.signature }), /owner signature/)
  await assert.rejects(a.send(b, first, { ...b.record, keyPackage: outsider.record.keyPackage }), /owner signature/)
  await a.checkHistory([])

  const request = relay(await a.send(b, first))
  assertCiphertext(request, secrets)
  assert(request.welcome)
  await assert.rejects(outsider.receive(a, request), /invalid Welcome/)
  await outsider.checkHistory([])
  await outsider.close()
  await assert.rejects(b.receive(a, request, expired), /invalid authorization lifetime/)
  await assert.rejects(b.receive(a, request, future), /invalid authorization lifetime/)
  await assert.rejects(b.receive(a, request, conflict), /unauthorized group member/)
  await assert.rejects(b.receive(a, { ...request, message: alter(request.message) }), /invalid or repeated message/)
  await assert.rejects(b.receive(a, { ...request, welcome: alter(request.welcome) }), /invalid Welcome|join/)
  await b.checkHistory([])
  assert.equal(await b.receive(a, request), first)
  const entries = [{ from: a.author, text: first }]
  await Promise.all([a.checkHistory(entries), b.checkHistory(entries)])
  t.diagnostic('Rejected swapped grants, package substitution, outsider, expired and future grants, wrong device and altered first packets')

  await Promise.all([a.close(), b.close()])
  loads.push(await a.start(), await b.start())
  await Promise.all([a.checkHistory(entries), b.checkHistory(entries)])
  await assert.rejects(b.receive(a, request), /repeated Welcome/)
  await assert.rejects(b.send(a, reply, older), /stale authorization/)
  await assert.rejects(b.send(a, reply, conflict), /conflicting authorization/)
  await b.checkHistory(entries)
  const response = relay(await b.send(a, reply))
  assertCiphertext(response, secrets)
  assert.equal(response.welcome, undefined)
  await assert.rejects(a.receive(b, { ...response, message: alter(response.message) }), /invalid or repeated message/)
  assert.equal(await a.receive(b, response), reply)
  entries.push({ from: b.author, text: reply })
  await Promise.all([a.checkStorage(), b.checkStorage()])
  await Promise.all([a.close(), b.close()])

  loads.push(await a.start(), await b.start())
  await assert.rejects(a.receive(b, response), /invalid or repeated message/)
  await Promise.all([a.checkHistory(entries), b.checkHistory(entries)])
  t.diagnostic('Both original Seedit authors and devices retained the full exchange across two browser shutdowns')

  // A failed persistence step must not release a packet or append local history.
  await assert.rejects(a.page.evaluate(async ({ expected, peer }) => {
    const put = IDBObjectStore.prototype.put
    try {
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'devices') throw new Error('test storage failure')
        return put.apply(this, args)
      }
      return await window.m0.current.send(expected, peer, 'must not escape')
    } finally {
      IDBObjectStore.prototype.put = put
    }
  }, { expected: b.author, peer: b.record }), /test storage failure/)
  await a.checkHistory(entries)

  // Two tabs may start from the same author. Neither may overwrite a send.
  const second = await a.context.newPage()
  assert.equal((await connect(second)).author, a.author)
  const messages = ['first tab', 'second tab']
  const packets = await Promise.all([a.page, second].map((page, i) =>
    page.evaluate(({ expected, peer, text }) => window.m0.current.send(expected, peer, text),
      { expected: b.author, peer: b.record, text: messages[i] })
  ))
  for (const [i, packet] of packets.entries()) {
    assertCiphertext(packet, messages)
    assert.equal(await b.receive(a, relay(packet)), messages[i])
  }
  const history = await second.evaluate(() => window.m0.current.history())
  assert.deepEqual(history.slice(0, 2), entries)
  assert.deepEqual(history.slice(2).map(entry => entry.text).sort(), messages)
  await second.close()
  t.diagnostic('Aborted save left history unchanged, concurrent tabs retained both sends')
  t.diagnostic('Module load + initialization (ms, local static route) ' + loads.map(v => v.toFixed(1)).join(', '))
  t.diagnostic('First packet / reply (JSON bytes) ' + [request, response].map(p => JSON.stringify(p).length).join(' / '))
})

test('Seedit key import switches accounts without inheriting the previous device', { timeout: 90_000 }, async t => {
  const local = new Browser('', process.env.M0_BROWSER ?? 'chromium')
  t.after(() => local.close())
  await local.start()
  await local.enroll()
  const { page } = local
  await page.evaluate(() => { location.hash = '/settings' })
  await page.getByRole('button', { name: 'Import account key', exact: true }).click()
  // Generate a second throwaway account entirely in this browser. The form
  // passes it to Seedit's importAccountKey, with no hosting service or login.
  await page.locator('dialog input[name=key]').evaluate(input => {
    input.value = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/=+$/, '')
  })
  await page.locator('dialog button[type=submit]').click()
  await page.locator('dialog input[name=email]').waitFor()
  await page.locator('dialog button[aria-label]').first().click()
  await page.evaluate(() => { location.hash = '/settings/account-data' })
  await showEditor(page)
  await assert.rejects(page.evaluate(() => window.m0.current.history()), /active account changed/)
  const imported = await connect(page)
  assert.notEqual(imported.author, local.author)
  await assert.rejects(page.evaluate(() => window.m0.current.record()), /no device for this author/)
  const next = await page.evaluate(() => window.m0.enroll(1))
  assert.equal(next.author, imported.author)
  assert.notEqual(next.keyPackage, local.record.keyPackage)
  assert.deepEqual(await page.evaluate(() => window.m0.current.history()), [])
})

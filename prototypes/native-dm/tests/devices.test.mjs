import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Host, Account } from '../scripts/m1/fixture.mjs'

async function setup(t, count = 1) {
  const root = await mkdtemp(join(os.tmpdir(), 'bitsocial-m1-device-'))
  const hosts = Array.from({ length: count }, (_, i) => new Host(root, 'host-' + i))
  let member
  t.after(async () => {
    await member?.close()
    for (const host of hosts) await host.stop()
    await rm(root, { force: true, recursive: true })
  })
  for (const host of hosts) await host.start()
  member = new Account(root, 'profile', {}, hosts)
  await member.open()
  return { member, hosts }
}

test('only an unambiguous first invitation refusal frees the choice of mailbox', async t => {
  const { member, hosts: [a, b] } = await setup(t, 2)
  const enroll = (host, code = host.registration) => member.call('enroll', host.origin, code)
  await assert.rejects(enroll(a, crypto.randomUUID()), /invitation-required/)
  await member.close()
  await member.open()
  await member.page.evaluate(() => {
    const original = window.fetch
    window.fetch = async (...args) => {
      const response = await original(...args)
      if (response.url.endsWith('/m1/enroll') && response.ok) throw new TypeError('lost receipt')
      return response
    }
  })
  await assert.rejects(enroll(b), /unreachable/)
  const { route } = await (await fetch(b.origin + '/m1/route/' + member.author)).json()
  await member.close()
  await member.open()
  await assert.rejects(enroll(b, crypto.randomUUID()), /invitation-required/)
  await assert.rejects(enroll(a), /wrong-host/)
  assert.deepEqual(await enroll(b), route)
})

test('targeted pull retries the same stock after a lost receipt and stops at the target', async t => {
  const { member, hosts: [host] } = await setup(t)
  await member.call('enroll', host.origin, host.registration, 2)
  const bodies = []
  const watch = () => member.page.on('request', request => {
    if (request.method() === 'POST' && request.url() === host.origin + '/m1/stock') {
      bodies.push(request.postDataJSON().body)
    }
  })
  watch()
  await member.page.evaluate(() => {
    const original = window.fetch
    window.fetch = async (...args) => {
      const result = await original(...args)
      if (result.url.endsWith('/m1/stock') && result.ok) throw new TypeError('lost receipt')
      return result
    }
  })
  const pull = () => member.call('pull', { replenishTo: 4 })
  await member.call('pull')
  assert.equal(bodies.length, 0)
  await assert.rejects(pull(), /unreachable/)
  await member.close()
  await member.open()
  watch()
  await pull()
  await pull()
  assert.equal(bodies.length, 2)
  assert.equal(JSON.parse(bodies[0]).grants.length, 2)
  assert.equal(bodies[1], bodies[0])
  await assert.rejects(member.call('pull', { replenishTo: 13 }), /invalid-stock/)
  assert.equal((await member.call('refill', 1)).available, 5)
})

test('a different shared account prevents a late commit, send or return to the old tab', async t => {
  const { member, hosts: [host] } = await setup(t)
  await member.call('enroll', host.origin, host.registration)
  const requests = []
  member.page.on('request', request => {
    if (request.method() === 'POST' && request.url().startsWith(host.origin + '/m1/')) requests.push(request.url())
  })
  await member.page.evaluate(() => {
    window.selected = true
    window.guarded = window.withSelection(async () => window.selected)
  })
  // The account may change during local encryption or while signing an HTTP request.
  for (const method of ['encrypt', 'sign']) {
    await assert.rejects(member.page.evaluate(async method => {
      const original = crypto.subtle[method]
      crypto.subtle[method] = async function (...args) {
        const result = await original.apply(this, args)
        window.selected = false
        return result
      }
      try {
        return await (method === 'encrypt' ? window.guarded.refill(1) : window.guarded.pull())
      } finally {
        crypto.subtle[method] = original
        window.selected = true
      }
    }, method), /account-changed/)
    assert.deepEqual(requests, [])
  }
  await assert.rejects(member.page.evaluate(async () => {
    const original = window.fetch
    window.fetch = async (...args) => {
      const result = await original(...args)
      if (result.url.endsWith('/m1/fetch')) window.selected = false
      return result
    }
    try { return await window.guarded.pull() } finally { window.fetch = original }
  }), /account-changed/)
  await assert.rejects(member.page.evaluate(() => window.guarded.status()), /account-changed/)
  assert.deepEqual(requests, [host.origin + '/m1/fetch'])
  // The cancelled refill never committed a batch for the original account.
  assert.equal((await member.call('refill', 2)).available, 6)
})

test('Seedit retains the current device on rejected replacement and recovers after a lost enrollment receipt', async t => {
  const { member, hosts: [host] } = await setup(t)
  const manage = (action, token = host.registration) => member.call(action, host.origin, token)
  const publicRoute = () => fetch(host.origin + '/m1/route/' + member.author)
  const original = await manage('enroll')
  await assert.rejects(manage('replace', crypto.randomUUID()), /invitation-required/)
  await member.close()
  await member.open()
  assert.equal((await member.call('status')).route.sequence, original.sequence)
  assert.deepEqual((await member.call('pull')).history, [])
  await member.page.evaluate(() => {
    const original = window.fetch
    window.fetch = async (...args) => {
      const result = await original(...args)
      if (result.url.endsWith('/m1/enroll') && result.ok) throw new TypeError('lost enrollment receipt')
      return result
    }
  })
  await assert.rejects(manage('replace'), /unreachable/)
  const installed = (await (await publicRoute()).json()).route
  assert.equal(installed.sequence, 2)
  await member.close()
  await member.open()
  assert.deepEqual(await manage('replace'), installed)
  assert.equal((await member.call('refill', 2)).available, 6)
  assert.equal((await member.call('pull')).route.signature, installed.signature)
  await assert.rejects(member.call('refill', 7), /stock-full/)
  assert.equal((await member.call('refill', 1)).available, 7)
  const disabled = await manage('revoke')
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.sequence, 3)
  assert.equal((await publicRoute()).status, 404)
  await assert.rejects(member.call('pull'), /revoked/)
  const next = await manage('replace')
  assert.equal(next.sequence, 4)
  assert.deepEqual((await (await publicRoute()).json()).route, next)
})

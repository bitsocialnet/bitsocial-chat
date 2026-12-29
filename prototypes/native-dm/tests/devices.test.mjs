import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Host, Account } from '../scripts/m1/fixture.mjs'

test('Seedit retains the current device on rejected replacement and recovers after a lost enrollment receipt', async t => {
  const root = await mkdtemp(join(os.tmpdir(), 'bitsocial-m1-device-'))
  const host = new Host(root, 'host')
  let member
  t.after(async () => {
    await member?.close()
    await host.stop()
    await rm(root, { force: true, recursive: true })
  })
  await host.start()
  member = new Account(root, 'profile', {}, [host])
  await member.open()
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

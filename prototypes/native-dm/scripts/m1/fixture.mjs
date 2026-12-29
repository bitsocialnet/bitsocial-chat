import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { launch, origin } from '../browser.mjs'
import { connect } from '../seedit.mjs'
import { profileOptions } from './network.mjs'

export class Host {
  registration = randomBytes(32).toString('hex')
  constructor(root, name) { this.filename = join(root, name + '.sqlite') }

  async start(offset = 0) {
    const child = this.child = fork(new URL('host.mjs', import.meta.url), [], { execArgv: [] })
    const listening = Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(15_000) }),
      once(child, 'exit').then(() => { throw new Error('mailbox exited before listening') }),
    ])
    const port = this.origin ? Number(new URL(this.origin).port) : 0
    child.send({ port, filename: this.filename, registration: this.registration, offset })
    const [url] = await listening
    if (this.origin) assert.equal(this.origin, url)
    this.origin = url
    return this
  }

  async stop(crash = false) {
    const child = this.child
    this.child = null
    if (!child || child.exitCode !== null || child.signalCode) return
    const exit = once(child, 'exit')
    if (crash) child.kill('SIGKILL')
    else child.disconnect()
    const [code, signal] = await exit
    if (crash) assert.equal(signal, 'SIGKILL')
    else assert.equal(code, 0)
  }
}

export async function lookup(network, author) {
  const remote = await network.reader.getCommunity({ address: author })
  const { anchor, roles, suggested } = remote.raw.communityIpfs
  return { address: remote.address, anchor, roles, suggested }
}

export class Account {
  constructor(root, name, network, hosts) {
    this.profile = join(root, name)
    this.network = network
    this.mailboxes = hosts.map(host => host.origin)
  }

  async open(offset = 0) {
    this.offset = offset
    this.context = await launch(this.profile, process.env.M1_BROWSER || 'chromium', false,
      { rpc: this.network.endpoint, mailboxes: this.mailboxes })
    await this.context.exposeFunction('lookupProfile', author => lookup(this.network, author))
    this.page = await this.attach(this.context.pages()[0])
    return this
  }

  async attach(page) {
    page.setDefaultTimeout(20_000)
    const { author } = await connect(page, this.mailboxes)
    if (this.author) assert.equal(author, this.author, 'wrong Seedit account after restart')
    this.author = author
    if (this.offset) await page.evaluate(seconds => {
      const clock = Date.now
      Date.now = () => clock() + seconds * 1000
    }, this.offset)
    return page
  }

  async tab() { return this.attach(await this.context.newPage()) }

  call(method, ...args) {
    return this.page.evaluate(([op, args]) => window.box[op](...args), [method, args])
  }

  async enroll(host, count) {
    const route = this.route = await this.call('enroll', host.origin, host.registration, count)
    assert.equal(route.author, this.author)
    const community = this.community = await this.network.publisher.createCommunity(profileOptions(this.author, route))
    const record = await this.page.evaluate(async minterIpnsName => {
      const { createAnchorIpnsRecord } = await import('/pkg/anchor.mjs')
      const anchorSigner = JSON.parse(document.getElementById('ACCOUNT_DATA_EDITOR').env.editor.getValue()).account.signer
      return Array.from(await createAnchorIpnsRecord({ anchorSigner, minterIpnsName, sequence: 0 }))
    }, community.signer.address)
    await community.publishAnchorRecord(Uint8Array.from(record))
    const update = once(community, 'update', { signal: AbortSignal.timeout(30_000) })
    await community.start()
    await update
    const profile = await lookup(this.network, this.author)
    assert.equal(profile.address, this.author)
    assert.equal(profile.anchor.publicKey, this.author)
    assert.deepEqual(profile.suggested, { uiType: 'author', bitsocialChat: route })
    return this
  }

  async publishRoute(route) {
    // The delegate may write anything here. The sender must still check
    // the owner's independent signature and the existing conversation pin.
    await this.community.edit({ suggested: { uiType: 'author', bitsocialChat: route } })
    for (let i = 0; i < 20; i++) {
      const profile = await lookup(this.network, this.author)
      if (isDeepStrictEqual(profile.suggested?.bitsocialChat, route)) return
      await delay(500)
    }
    assert.fail('new profile extension was not published')
  }

  async publicPost(title) {
    const page = await this.context.newPage()
    page.setDefaultTimeout(20_000)
    page.on('dialog', dialog => dialog.accept())
    try {
      await page.goto(origin + '/?ui=modern#/settings/advanced')
      await page.getByLabel('Full node WebSocket RPC URL').fill(this.network.endpoint)
      const reload = page.waitForEvent('load')
      await page.locator('form button[type=submit]').last().click()
      await reload
      await page.waitForFunction(() => document.querySelector('#full-node-rpc-status')?.textContent?.toLowerCase().includes('online'))
      await page.goto(origin + '/#/s/' + this.author + '/submit')
      await page.locator('#modern-submit-title').fill(title)
      await page.locator('form button[type=submit]').last().click()
      await page.waitForFunction(() => !location.hash.endsWith('/submit'))
      await page.getByText(title, { exact: true }).first().waitFor()
      for (let i = 0; i < 20; i++) {
        const current = await this.network.reader.getCommunity({ address: this.author })
        if (JSON.stringify(current.raw.communityIpfs).includes(title)) {
          await page.reload()
          await page.getByText(title, { exact: true }).first().waitFor()
          return
        }
        await delay(500)
      }
      assert.fail('independent reader did not find the public post')
    } finally { await page.close() }
  }

  async close() {
    await this.context?.close()
    this.context = this.page = null
  }

  async dispose() {
    await this.close()
    await this.community?.stop()
  }
}

import { origin } from './browser.mjs'

// Playwright adapter for a freshly generated account in the pinned app. Nothing
// from the editor leaves this page except an address and signatures. Keep this
// helper outside the web client. Do not run it in an existing browser profile.
export async function connect(page, mailboxes) {
  await page.goto(origin + '/?ui=modern#/settings/account-data', { waitUntil: 'domcontentloaded' })
  await showEditor(page)
  return page.evaluate(async allowedOrigins => {
    const account = () => JSON.parse(document.getElementById('ACCOUNT_DATA_EDITOR').env.editor.getValue()).account
    const author = () => {
      const { author, signer } = account()
      if (signer.type !== 'ed25519' || signer.address !== author.address) throw new Error('unexpected Seedit account')
      return signer.address
    }
    const start = performance.now()
    const { client, ready } = await import('/web/client.mjs')
    await ready
    const loadMs = performance.now() - start
    const current = client(author)
    const base64url = value => value.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    const sign = async bytes => {
      const { signer } = account()
      const key = await crypto.subtle.importKey('jwk', {
        crv: 'Ed25519', kty: 'OKP', x: base64url(signer.publicKey), d: base64url(signer.privateKey),
      }, 'Ed25519', false, ['sign'])
      return new Uint8Array(await crypto.subtle.sign('Ed25519', key, bytes))
    }
    // A second valid grant from this same author lets the test distinguish
    // rollback/conflict from a merely invalid signature. Discard its device.
    const alternate = async (sequence, offset = 0) => {
      const { step } = await import('/pkg/bitsocial_chat_m0.js')
      const [{ local }] = JSON.parse(step(JSON.stringify({ op: 'prepare', author: author(), sequence })))
      local.notBefore += offset
      local.expires += offset
      local.signature = await signRecord(local)
      return local
    }
    const signRecord = async record => {
      if (record.author !== author() || record.version !== 1 || record.signature !== ''
        || !/^[a-zA-Z0-9_-]{1,8192}$/.test(record.keyPackage)
        || ![record.sequence, record.notBefore, record.expires].every(Number.isSafeInteger)
        || record.expires !== record.notBefore + 86400) throw new Error('unexpected device draft')
      const bytes = new TextEncoder().encode([
        'bitsocial-chat/m0/device/v1', record.author, record.sequence, record.notBefore, record.expires, record.keyPackage,
      ].join('\n'))
      return base64url(btoa(String.fromCharCode(...await sign(bytes))))
    }
    window.m0 = { current, enroll: sequence => current.enroll(sign, sequence), alternate, signRecord }
    if (allowedOrigins) {
      const { mailboxClient } = await import('/web/mail-client.mjs')
      const options = { currentAuthor: author, sign, lookup: window.lookupProfile, allowedOrigins }
      window.box = mailboxClient(options)
      window.withSelection = isSelected => mailboxClient({ ...options, isSelected })
    }
    return { author: author(), loadMs }
  }, mailboxes)
}

export async function showEditor(page) {
  await page.locator('[aria-labelledby="account-data-warning"] button').click()
  await page.waitForFunction(() => {
    const value = document.getElementById('ACCOUNT_DATA_EDITOR')?.env?.editor.getValue()
    return value && Boolean(JSON.parse(value).account?.signer?.address)
  })
}

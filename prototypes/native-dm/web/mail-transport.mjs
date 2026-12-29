import { MailError, MAX_BODY, prove, requireThat, verifyRoute } from './mail-protocol.mjs'

// The app supplies an independently verified PKC result. An arbitrary URL,
// display name or unverified profile JSON is not a discovery mechanism.
export async function discover(lookup, author, allowedOrigins, pin) {
  let profile, timer
  try {
    // Never let an unavailable profile hold the per-author Web Lock forever.
    profile = await Promise.race([
      lookup(author),
      new Promise((_, reject) => { timer = setTimeout(reject, 10_000) }),
    ])
  } catch {
    throw new MailError('profile-unavailable', 503)
  } finally { clearTimeout(timer) }
  requireThat(profile?.address === author && profile.anchor?.publicKey === author
    && profile.roles?.[author]?.role === 'owner' && profile.suggested?.uiType === 'author', 'wrong-profile')
  const route = profile.suggested.bitsocialChat
  requireThat(route, 'missing-route', 404)
  verifyRoute(route, author)
  requireThat(allowedOrigins.includes(route.origin), 'untrusted-host', 403)
  requireThat(!pin || pin === route.signature, 'device-changed', 409)
  return route
}

async function readResponse(response, maxBytes) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0, text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.length
    if (bytes > maxBytes) {
      await reader.cancel()
      throw new MailError('response-too-large', 502)
    }
    text += decoder.decode(value, { stream: true })
  }
  return JSON.parse(text + decoder.decode())
}

export async function post({ data, signer }, check, origin, op, body, invitation) {
  const proof = await prove(signer, data.route, origin, op, body)
  const headers = { 'content-type': 'application/json' }
  if (op === 'enroll') headers.authorization = 'Bearer ' + invitation
  const payload = JSON.stringify(proof)
  requireThat(new TextEncoder().encode(payload).length <= MAX_BODY, 'too-large', 413)
  await check()
  try {
    const response = await fetch(origin + '/m1/' + op, {
      method: 'POST', headers, body: payload, mode: 'cors', credentials: 'omit',
      cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(8000),
    })
    const result = await readResponse(response, op === 'fetch' ? 512 * 1024 : MAX_BODY)
    if (!response.ok) {
      const code = /^[a-z-]{1,48}$/.test(result?.error) ? result.error : 'mailbox-error'
      throw new MailError(code, response.status)
    }
    return result
  } catch (error) {
    if (error instanceof MailError) throw error
    throw new MailError('unreachable', 503)
  } finally { await check() }
}

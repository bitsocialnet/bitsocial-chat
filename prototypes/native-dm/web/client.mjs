// Test-only, one preselected peer per local account. This module never receives
// an account key. The app supplies its current address and a signing callback.
import initialize, { step } from '../pkg/bitsocial_chat_m0.js'

import { openDatabase, read, write } from './vault.mjs'

export const ready = initialize()

function invoke(request) {
  return JSON.parse(step(JSON.stringify(request)))
}

export function client(currentAuthor) {
  const author = currentAuthor()
  if (!author) throw new Error('no active account')
  const check = () => {
    if (currentAuthor() !== author) throw new Error('active account changed')
  }

  // Serialise read/advance/write, including across tabs. A failed operation
  // discards the in-memory provider and leaves the prior snapshot untouched.
  async function access(operation, create = false) {
    await ready
    return navigator.locks.request('bitsocial-chat/m0/' + author, async () => {
      const db = await openDatabase('bitsocial-chat-m0-v1')
      try {
        check()
        const saved = await read(db, author)
        check()
        if (create && saved) throw new Error('already enrolled')
        if (!create && !saved) throw new Error('no device for this author')
        const { result, next } = await operation(saved)
        if (next) await write(db, author, next, check)
        check()
        return result
      } finally {
        db.close()
      }
    })
  }

  function exchange(op, expected, peer, input) {
    return access(({ key, data }) => {
      const [state, result] = invoke({ op, state: data.state, expected, peer, ...input })
      const entry = op === 'send' ? { from: author, text: input.text } : { from: expected, text: result }
      return { result, next: { key, data: { state, history: [...data.history, entry] } } }
    })
  }

  return {
    enroll(sign, sequence = 1) {
      return access(async () => {
        const [draft, challenge] = invoke({ op: 'prepare', author, sequence })
        const bytes = Uint8Array.from(atob(challenge.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
        const signed = await sign(bytes)
        check()
        const signature = btoa(String.fromCharCode(...signed)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
        const [state, result] = invoke({ op: 'authorize', state: draft, signature })
        const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
        return { result, next: { key, data: { state, history: [] } } }
      }, true)
    },
    record: () => access(({ data }) => ({ result: data.state.local })),
    history: () => access(({ data }) => ({ result: data.history })),
    send: (expected, peer, text) => exchange('send', expected, peer, { text }),
    receive: (expected, peer, packet) => exchange('receive', expected, peer, { packet }),
  }
}

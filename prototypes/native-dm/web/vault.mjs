const utf8 = new TextEncoder()
const decode = new TextDecoder('utf-8', { fatal: true })
const store = 'devices'

export function openDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(store)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function transaction(db, slot, value, remove) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, value ? 'readwrite' : 'readonly', { durability: 'strict' })
    const devices = tx.objectStore(store)
    const request = value ? devices.put(value, slot) : devices.get(slot)
    if (remove) devices.delete(remove)
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error ?? new Error('device storage aborted'))
  })
}

export async function read(db, author, slot = author) {
  const saved = await transaction(db, slot)
  if (!saved) return null
  const { key, iv, sealed } = saved
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(slot) }, key, sealed)
  const data = JSON.parse(decode.decode(bytes))
  if ((data.route?.author ?? data.state.local.author) !== author) throw new Error('wrong account')
  return { key, data, signer: saved.signer }
}

export function discardPending(db, author, check) {
  check()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite', { durability: 'strict' })
    tx.objectStore(store).delete('pending/' + author)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('device storage aborted'))
  })
}

export async function write(db, slot, { key, data, signer }, check, remove) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8.encode(slot) }, key, utf8.encode(JSON.stringify(data))
  )
  await check()
  // Group state and visible history change in one transaction. Never return an
  // outbound packet to the caller until that transaction has committed.
  await transaction(db, slot, signer ? { key, iv, sealed, signer } : { key, iv, sealed }, remove)
}

import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

const files = ['pkg/bitsocial_chat_m0_bg.wasm', 'pkg/bitsocial_chat_m0.js', 'web/vault.mjs']
if (process.argv.includes('--mail')) files.push('web/mail-client.mjs', 'web/mail-transport.mjs', 'web/mail-protocol.mjs')
else files.push('web/client.mjs')
let raw = 0, gzip = 0
for (const name of files) {
  const data = await readFile(new URL('../' + name, import.meta.url))
  const compressed = gzipSync(data).length
  raw += data.length
  gzip += compressed
  console.log(name, data.length, 'bytes raw,', compressed, 'bytes gzip')
}
console.log('Total', raw, 'bytes raw,', gzip, 'bytes gzip')

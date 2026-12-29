// Local integration fixture. A fresh, offline Kubo and a token-protected PKC
// RPC node provide the real profile and public posting path, separate from DM.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'
import { createServer } from 'node:http'
import Rpc from '../../target/seedit/node_modules/@pkcprotocol/pkc-js/dist/bundled/rpc/src/index.js'
import PKC from '../../target/seedit/node_modules/@pkcprotocol/pkc-js/dist/bundled/index.js'

export async function network() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'bitsocial-m1-profile-'))
  const env = { ...process.env, IPFS_PATH: path.join(root, 'ipfs'), IPFS_AUTO_UPDATE: 'false' }
  const server = createServer()
  let kubo, rpc, reader
  const close = async () => {
    await reader?.destroy()
    await rpc?.destroy()
    server.close()
    if (kubo && kubo.exitCode === null && !kubo.signalCode) {
      const stopped = once(kubo, 'exit')
      kubo.kill()
      await stopped
    }
    await rm(root, { force: true, recursive: true })
  }
  try {
    execFileSync('ipfs', ['init', '--profile=test', '--empty-repo'], { env })
    const configPath = path.join(env.IPFS_PATH, 'config')
    const config = JSON.parse(await readFile(configPath))
    config.Bootstrap = []
    config.Addresses.Swarm = []
    config.Addresses.API = '/ip4/127.0.0.1/tcp/0'
    config.Addresses.Gateway = ''
    config.Discovery = { MDNS: { Enabled: false } }
    config.AutoConf = { Enabled: false }
    await writeFile(configPath, JSON.stringify(config))
    kubo = spawn('ipfs', ['daemon', '--offline'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
    const ready = createInterface({ input: kubo.stdout })
    const timeout = setTimeout(() => kubo.kill(), 20_000)
    try {
      for await (const line of ready) {
        if (line.includes('Daemon is ready')) break
      }
    } finally { clearTimeout(timeout) }
    const api = await readFile(path.join(env.IPFS_PATH, 'api'), 'utf8')
    const port = api.trim().match(/^\/ip4\/127\.0\.0\.1\/tcp\/(\d+)$/)?.[1]
    if (!port) throw new Error('Expected local Kubo API')
    const url = 'http://127.0.0.1:' + port + '/api/v0'
    const options = {
      kuboRpcClientsOptions: [url], pubsubKuboRpcClientsOptions: [url], ipfsGatewayUrls: [],
      httpRoutersOptions: [], resolveAuthorNames: false, publishInterval: 1000, updateInterval: 500,
    }
    const token = randomBytes(32).toString('hex')
    rpc = await Rpc.PKCWsServer({
      server, authKey: token, requireAuthKey: true,
      pkcOptions: { ...options, dataPath: path.join(root, 'publisher') },
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    reader = await PKC({ ...options, dataPath: path.join(root, 'reader') })
    const endpoint = 'ws://127.0.0.1:' + server.address().port + '/' + token
    // Inspect only this fixture's empty-at-start repository, including obsolete
    // blocks. Use a known public marker so an empty scan cannot count as a pass.
    async function checkBlocks(publicMarker, privateMarkers) {
      const request = async action => {
        const response = await fetch(url + '/' + action, { method: 'POST', signal: AbortSignal.timeout(10_000) })
        if (!response.ok) throw new Error('test Kubo inspection failed')
        return response
      }
      const refs = (await (await request('refs/local')).text()).trim().split('\n')
      let found = false
      for (const ref of refs) {
        const cid = JSON.parse(ref).Ref
        const block = await request('block/get?arg=' + encodeURIComponent(cid))
        const bytes = Buffer.from(await block.arrayBuffer())
        if (privateMarkers.some(marker => bytes.includes(marker))) throw new Error('private data in IPFS block')
        found ||= bytes.includes(publicMarker)
      }
      if (!found) throw new Error('public post absent from test Kubo')
      return refs.length
    }
    return { close, endpoint, reader, publisher: rpc.pkc, checkBlocks }
  } catch (error) {
    await close()
    throw error
  }
}

export function profileOptions(author, route) {
  return {
    anchor: { publicKey: author }, title: 'Disposable Seedit profile',
    roles: { [author]: { role: 'owner' } },
    suggested: { uiType: 'author', bitsocialChat: route },
    settings: {
      fetchThumbnailUrls: false, disablePubsubChallengeExchange: true,
      challenges: [{ name: 'fail', exclude: [{ roles: ['owner'] }] }],
      pages: { posts: [{ name: 'new', preloaded: true }], replies: [] },
    },
  }
}

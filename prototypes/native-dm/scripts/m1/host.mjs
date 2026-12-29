// Test process only. The actual service has no clock controls or fault hooks.
import { serve } from '../../mailbox/server.mjs'
import { origin as appOrigin } from '../browser.mjs'

process.umask(0o077)
process.once('message', async ({ offset, ...options }) => {
  const clock = Date.now
  Date.now = () => clock() + offset * 1000
  const host = await serve({ appOrigin, ...options })
  process.once('disconnect', async () => { await host.close() })
  process.send(host.origin)
})

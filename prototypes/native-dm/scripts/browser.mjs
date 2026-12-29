import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium, firefox, webkit } from '../target/seedit/node_modules/playwright/index.mjs'

const root = path.dirname(import.meta.dirname)
export const origin = 'http://127.0.0.1:7777'
const contentTypes = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
}

// No listening server, no existing browser profile, no account service or peers.
// Playwright supplies only static GETs for the local build and the test modules.
export async function launch(profile, engine = 'chromium', feedOnly = false) {
  const driver = { chromium, firefox, webkit }[engine]
  if (!driver?.launchPersistentContext) throw new Error('Unsupported browser')
  const context = await driver.launchPersistentContext(profile, {
    serviceWorkers: 'block', locale: 'en-US', viewport: { width: 1280, height: 900 },
    args: engine === 'chromium' ? ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] : [],
  })
  try {
    await context.routeWebSocket('**/*', ws => ws.close())
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin || request.method() !== 'GET') {
        return route.abort()
      }
      const file = url.pathname === '/' ? '/index.html' : url.pathname
      const dir = !feedOnly && /^\/(web|pkg)\//.test(file)
        ? root : path.join(root, feedOnly ? 'target/seedit-profile' : 'target/seedit/build')
      try {
        const body = await readFile(path.join(dir, file))
        return route.fulfill({ body, contentType: contentTypes[path.extname(file)] ?? 'application/octet-stream' })
      } catch {
        return route.fulfill({ status: 404, body: '' })
      }
    })
    return context
  } catch (error) {
    await context.close()
    throw error
  }
}

import { launch, origin } from './browser.mjs'
import config from '../target/seedit/scripts/react-perf/config.mjs'

for (const name of ['populated-modern-feed', 'populated-feed']) {
  const scenario = config.targets[0].scenarios.find(item => item.name === name)
  const samples = []
  for (let i = 0; i < 5; i++) {
    const browser = await launch('', 'chromium', true)
    try {
      const page = browser.pages()[0]
      await scenario.prepare({ page })
      // The fixture's page route calls continue(), which would skip our local static transport.
      await page.unroute('**/*')
      await page.goto(origin + scenario.path, { waitUntil: 'domcontentloaded' })
      const selector = name.includes('modern') ? 'article' : '.expando-button'
      await page.waitForFunction(s => document.querySelectorAll(s).length >= 5, selector)
      samples.push(Math.round(await page.evaluate(() => performance.now())))
    } finally {
      await browser.close()
    }
  }
  console.log(name, 'time to five posts (ms)', samples, 'median', samples.toSorted((a, b) => a - b)[2])
}

// Run a single real Seedit ⇄ native exchange. The peer command is supplied by
// the local runner, e.g. xcrun simctl spawn or adb shell -T on a new emulator.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { launch } from './browser.mjs'
import { connect } from './seedit.mjs'

const [command, ...args] = process.argv.slice(2)
assert(command, 'pass the native peer executable and any arguments')
const contexts = []
async function freshAuthor() {
  const context = await launch('')
  contexts.push(context)
  const page = context.pages()[0]
  const { author } = await connect(page)
  return { page, author }
}

try {
  const alice = await freshAuthor()
  const bob = await freshAuthor()
  assert.notEqual(alice.author, bob.author)
  const sender = await alice.page.evaluate(() => window.m0.enroll(1))
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], timeout: 45_000 })
  const finished = once(child, 'close')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const request = async value => {
    child.stdin.write(JSON.stringify(value) + '\n')
    const line = await lines.next()
    assert(!line.done, 'native peer closed the pipe')
    return JSON.parse(line.value)
  }
  try {
    const draft = await request([bob.author, alice.author])
    const signature = await bob.page.evaluate(record => window.m0.signRecord(record), draft)
    const recipient = await request(signature)
    assert.deepEqual(recipient, { ...draft, signature })
    const packet = await alice.page.evaluate(({ expected, recipient }) =>
      window.m0.current.send(expected, recipient, 'hello from Seedit 👋'), { expected: bob.author, recipient })
    assert(packet.welcome)
    const reply = await request([sender, packet])
    assert.equal(reply.welcome, undefined)
    const text = await alice.page.evaluate(({ expected, recipient, reply }) =>
      window.m0.current.receive(expected, recipient, reply), { expected: bob.author, recipient, reply })
    assert.equal(text, 'hello from native 📨')
    assert.deepEqual(await finished, [0, null])
    console.log('PASS Seedit → native → Seedit with two real Seedit owners and a native device restore')
  } finally {
    child.stdin.end()
    if (child.exitCode === null && !child.signalCode) child.kill()
    await finished
  }
} finally {
  await Promise.all(contexts.map(context => context.close()))
}

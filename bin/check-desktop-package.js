// bin/check-desktop-package.js
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { freePort, waitFor } from './chrome-session.js'

if (process.argv.length !== 3) throw new Error('Usage: node bin/check-desktop-package.js EXTRACTED_DIRECTORY')
const cwd = resolve(process.argv[2])
const windows = process.platform === 'win32'
const port = await freePort()
let bridgePort = await freePort()
while (bridgePort === port) bridgePort = await freePort()
const base = `http://127.0.0.1:${port}`
const bridge = `http://127.0.0.1:${bridgePort}/mcp`
const env = { ...process.env, PORT: String(port), PATH: windows ? process.env.SystemRoot + '\\System32' : '/usr/bin:/bin' }
const configPath = join(cwd, 'web/host.json')
const original = await readFile(configPath, 'utf8')
await writeFile(configPath, JSON.stringify({ ...JSON.parse(original), bridgePort }))
// Ignore child output so the bridge pairing token stays out of CI logs.
const server = windows
  // Run the executable directly so the test owns its process on Windows.
  ? spawn(resolve(cwd, 'runtime/node.exe'), ['bin/desktop.js', '--no-open', '--bridge'], { cwd, env, stdio: 'ignore' })
  : spawn('./Jiggy', ['--no-open', '--bridge'], { cwd, env, stdio: 'ignore' })
const exited = once(server, 'exit')
try {
  await Promise.race([
    exited.then(([code]) => { throw new Error(`Packaged server exited early with code ${code}`) }),
    waitFor('packaged desktop server', async () => {
      const response = await fetch(base + '/_jiggy/desktop')
      return response.ok && (await response.json()).ready
    }, 5000)
  ])
  const page = await fetch(base)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /app\.bundle\.js/)
  const catalogue = await fetch(base + '/catalogue/search?q=quartet&limit=5')
  assert.equal(catalogue.status, 200)
  assert.ok((await catalogue.json()).results.some(item => item.label === 'Quartet'))
  const rpc = await fetch(bridge, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  })
  assert.equal(rpc.status, 200)
  assert.ok((await rpc.json()).result.tools.some(tool => tool.name === 'audio_compare'))
} finally {
  server.kill()
  await exited.catch(() => {})
  await writeFile(configPath, original)
}
await assert.rejects(fetch(base, { signal: AbortSignal.timeout(1000) }))
await assert.rejects(fetch(bridge, { signal: AbortSignal.timeout(1000) }))
console.log('Packaged studio, catalogue and HTTP MCP bridge started and stopped successfully')

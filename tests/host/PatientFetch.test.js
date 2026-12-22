// tests/host/PatientFetch.test.js
//
// Against a real HTTP server and node's real fetch: a server that is quiet is the thing under test, and a fake one would be
// quiet in whatever way the test expected.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createServer } from 'node:http'
import { patientFetch } from '../../src/host/PatientFetch.js'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { parseText } from '../../src/rdf/parse.js'

const SILENCE = 150
let server
let base
let closed = 0

beforeAll(async () => {
  server = createServer((request, response) => {
    response.on('close', () => { if (!response.writableFinished) closed++ })
    if (request.url === '/never') return
    if (request.url === '/missing') { response.writeHead(404); response.end('no'); return }
    response.writeHead(200, { 'content-type': 'text/turtle', 'cache-control': 'no-store' })
    if (request.url === '/stalls') { response.write('half'); return }
    if (request.url === '/slow') {
      // Longer in all than the limit, and never quiet for as long as it.
      let sent = 0
      const timer = setInterval(() => {
        response.write('x')
        if (++sent === 8) { clearInterval(timer); response.end() }
      }, 50)
      return
    }
    response.end('hello')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})
afterAll(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })

const patient = patientFetch({ silenceMs: SILENCE })

describe('patientFetch', () => {
  it('is fetch for a server that answers', async () => {
    const response = await patient(`${base}/ok`)
    expect([response.ok, response.status, response.headers.get('cache-control')]).toEqual([true, 200, 'no-store'])
    expect(await response.text()).toBe('hello')
    expect((await patient(`${base}/missing`)).status).toBe(404)
  })

  it('gives up on one that never answers, says which, and lets the connection go', async () => {
    const before = closed
    await expect(patient(`${base}/never`)).rejects.toMatchObject({ name: 'TimeoutError', message: `nothing arrived from ${base}/never for 0.15 seconds` })
    await expect.poll(() => closed).toBe(before + 1)
  })

  it('gives up on one that stops half way', async () => {
    const response = await patient(`${base}/stalls`)
    expect(response.ok).toBe(true)
    await expect(response.arrayBuffer()).rejects.toMatchObject({ name: 'TimeoutError' })
  })

  it('waits for one that is slow and still sending', async () => {
    expect(await (await patient(`${base}/slow`)).text()).toBe('xxxxxxxx')
  })

  it('does not blame the server for a reader that is slow', async () => {
    const response = await patient(`${base}/ok`)
    await new Promise(resolve => setTimeout(resolve, SILENCE * 2))
    expect(await response.text()).toBe('hello')
  })

  it('still stops when the caller says so', async () => {
    const mine = new AbortController()
    const asked = patient(`${base}/never`, { signal: mine.signal })
    mine.abort(new Error('changed my mind'))
    await expect(asked).rejects.toThrow('changed my mind')
  })

  it('needs its limit', () => {
    expect(() => patientFetch({})).toThrow(/needs silenceMs/)
  })
})

describe('a plugin load from a quiet server', () => {
  const load = path => new PluginLoader({ fetch: patient, parse: parseText }).loadProfile(`${base}${path}`)

  it('fails at the fetch, and does not send the reader to look at CORS', async () => {
    for (const path of ['/never', '/stalls']) {
      const error = await load(path).catch(e => e)
      expect(error.step).toBe('fetch-profile')
      expect(error.message).toMatch(/nothing arrived/)
      expect(error.message).not.toMatch(/Access-Control/)
    }
  })

  it('says the same of a module that stops half way', async () => {
    const loader = new PluginLoader({ fetch: patient, parse: parseText })
    await expect(loader.fetchVerified({ location: `${base}/stalls` }, { kind: 'module' }))
      .rejects.toMatchObject({ step: 'fetch-resource', message: expect.stringMatching(/could not fetch the module.*nothing arrived/) })
  })

  it('uses the copy it holds, as when it is offline', async () => {
    const directory = { read: async () => ({ text: '<#a> <#b> <#c> .' }) }
    const dataset = await new PluginLoader({ fetch: patient, parse: parseText, directory }).fetchDataset(`${base}/stalls`)
    expect(dataset.size).toBe(1)
  })
})

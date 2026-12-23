// tests/host/VideoRoute.test.js
//
// The route on a real server, with a stand-in for the drawing: who may ask, one at a time, how it goes, and that nothing is left behind.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createServer, request as ask } from 'node:http'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createVideoRoute } from '../../src/host/VideoRoute.js'
import { createAppServer } from '../../bin/serve.js'
import { VIDEO_PATH } from '../../src/visual/VideoPath.js'

let server, route, asked, drawing
beforeEach(async () => {
  asked = []
  drawing = async () => {}
  route = createVideoRoute({
    maxBytes: 1000,
    render: async options => {
      asked.push({ ...options, heard: await readFile(options.wav, 'utf8') })
      options.onProgress(0.5)
      await drawing(options)
      await writeFile(options.output, 'the video')
      return options.output
    }
  })
  server = createServer((request, response) => route.handle(request, response)).listen(0, '127.0.0.1')
  await once(server, 'listening')
})
afterEach(async () => { await route.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) })

function call (method, path, { body, headers = {}, signal } = {}) {
  const host = `127.0.0.1:${server.address().port}`
  const own = method === 'POST' ? { origin: `http://${host}` } : { 'sec-fetch-site': 'same-origin' }
  return new Promise((resolve, reject) => {
    const sent = ask({ host: '127.0.0.1', port: server.address().port, method, path, headers: { host, ...own, ...headers }, signal }, async response => {
      let text = ''
      try { for await (const chunk of response) text += chunk } catch (error) { return reject(error) }
      resolve({ status: response.statusCode, text, lines: () => text.trim().split('\n').map(line => JSON.parse(line)) })
    })
    sent.on('error', reject)
    sent.end(body)
  })
}
const make = options => call('POST', `${VIDEO_PATH}?look=tunnel&seed=7&shape=square`, { body: 'the mix', ...options })

describe('making a video from the page', () => {
  it('takes the mix, says how it goes, and gives the file once', async () => {
    const lines = (await make()).lines()
    expect(asked).toMatchObject([{ look: 'tunnel', seed: 7, shape: 'square', heard: 'the mix' }])
    expect(lines.slice(0, 2)).toEqual([{ seconds: 0 }, { seconds: 0.5 }])
    const { id } = lines.at(-1)
    expect(await call('GET', `${VIDEO_PATH}/${id}`)).toMatchObject({ status: 200, text: 'the video' })
    expect((await call('GET', `${VIDEO_PATH}/${id}`)).status).toBe(404)
    // Cleared once the file has been sent, which is just after it has been received.
    await expect.poll(() => existsSync(dirname(asked[0].wav))).toBe(false)
  })

  it('says it is there to a page that asks, which is how the page knows to offer it', async () => {
    const answer = await call('GET', VIDEO_PATH)
    expect([answer.status, JSON.parse(answer.text)]).toEqual([200, { makesVideo: true }])
    expect((await call('GET', VIDEO_PATH, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
  })

  it('is only for a page this server gave, on this machine', async () => {
    for (const headers of [{ origin: 'https://other.test' }, { origin: '' }, { host: 'jiggy.test', origin: 'http://jiggy.test' }]) {
      expect((await make({ headers })).status, JSON.stringify(headers)).toBe(403)
    }
    expect((await call('GET', `${VIDEO_PATH}/x`, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect(asked).toEqual([])
  })

  it('makes one at a time', async () => {
    let finish
    drawing = () => new Promise(resolve => { finish = resolve })
    const first = make()
    await expect.poll(() => finish).toBeTruthy()
    expect((await make()).status).toBe(409)
    finish()
    expect((await first).lines().at(-1).id).toBeTruthy()
    drawing = async () => {}
    expect((await make()).status).toBe(200)
  })

  it('stops, and clears up, when the page goes away', async () => {
    let stopped = null
    drawing = ({ signal, wav }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => { stopped = dirname(wav); reject(signal.reason) })
    })
    const controller = new AbortController()
    const making = make({ signal: controller.signal })
    await expect.poll(() => asked.length).toBe(1)
    controller.abort()
    await expect(making).rejects.toThrow()
    await expect.poll(() => stopped).toBeTruthy()
    await expect.poll(() => existsSync(stopped)).toBe(false)
    drawing = async () => {}
    await expect.poll(async () => (await make()).status).toBe(200)
  })

  it('says why when it fails, when nothing was chosen and when the mix is too long', async () => {
    drawing = async () => { throw new Error('Install FFmpeg') }
    expect((await make()).lines().at(-1)).toEqual({ error: 'Install FFmpeg' })
    expect((await call('POST', `${VIDEO_PATH}?look=tunnel`, { body: 'x' })).status).toBe(400)
    for (const shape of ['', '&shape=round', '&shape=constructor']) {
      expect(await call('POST', `${VIDEO_PATH}?look=tunnel&seed=1${shape}`, { body: 'x' })).toMatchObject({ status: 400, text: 'Choose a shape: wide, square, upright' })
    }
    expect((await make({ body: 'x'.repeat(2000) }).catch(() => ({ status: 400 }))).status).toBe(400)
    expect(existsSync(dirname(asked[0].wav))).toBe(false)
  })

  it('is not on a server that was not given it, as the public one is not', async () => {
    const plain = createAppServer().listen(0, '127.0.0.1')
    await once(plain, 'listening')
    try {
      const base = `http://127.0.0.1:${plain.address().port}`
      expect((await fetch(`${base}${VIDEO_PATH}?look=tunnel&seed=1`, { method: 'POST', headers: { origin: base }, body: 'x' })).status).toBe(405)
    } finally { await new Promise(resolve => plain.close(resolve)) }
  })
})

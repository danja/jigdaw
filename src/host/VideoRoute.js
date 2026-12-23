// src/host/VideoRoute.js
//
// Making a video from the page: the desktop launcher (bin/desktop.js) and `npm run serve` answer here, and the public server, which is
// bin/serve.js without --video, does not. The page asks whether anybody does, sends the
// mix it rendered, hears how far the drawing has got, and fetches the finished file. Nothing is written but in a temporary folder,
// which goes when the video has been asked for, when the next one starts and when the server stops.
//
//   GET  /_jiggy/video                      { makesVideo: true }
//   POST /_jiggy/video?look=tunnel&seed=7&shape=wide   a WAV in; lines of JSON out, { seconds } and at the end { id } or { error }
//   GET  /_jiggy/video/<id>                 the MP4, once
import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { renderVideo } from './RenderVideo.js'
import { VIDEO_PATH } from '../visual/VideoPath.js'
import { SHAPES } from '../visual/Shapes.js'

const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
// Over an hour and a half of stereo at 48 kHz.
const MAX_BYTES = 1024 ** 3

export function createVideoRoute ({ render = renderVideo, maxBytes = MAX_BYTES } = {}) {
  let job = null
  let made = null

  function reply (response, status, message) {
    response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end(message)
  }
  const discard = async () => { const old = made; made = null; if (old) await rm(old.folder, { recursive: true, force: true }) }

  async function make (request, response, url) {
    if (job) return reply(response, 409, 'A video is already being made')
    const seed = Number(url.searchParams.get('seed'))
    const look = url.searchParams.get('look')
    const shape = url.searchParams.get('shape')
    if (!look || !url.searchParams.has('seed') || !Number.isInteger(seed)) return reply(response, 400, 'Choose a look and a whole number for its seed')
    if (!Object.hasOwn(SHAPES, shape ?? '')) return reply(response, 400, `Choose a shape: ${Object.keys(SHAPES).join(', ')}`)
    const controller = new AbortController()
    const mine = job = { controller, finished: null }
    // The page going away, or its Cancel, closes this.
    response.once('close', () => controller.abort())
    mine.finished = (async () => {
      let folder = null
      const say = line => { if (!response.destroyed) response.write(`${JSON.stringify(line)}\n`) }
      try {
        await discard()
        folder = await mkdtemp(join(tmpdir(), 'jiggy-video-'))
        const wav = join(folder, 'mix.wav')
        let size = 0
        await pipeline(request, new Transform({
          transform (chunk, _encoding, done) { size += chunk.length; done(size > maxBytes ? new Error('The mix is too long to send') : null, chunk) }
        }), createWriteStream(wav), { signal: controller.signal })
        response.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
        say({ seconds: 0 })
        const path = await render({ wav, look, seed, shape, output: join(folder, 'video.mp4'), signal: controller.signal, onProgress: seconds => say({ seconds }) })
        controller.signal.throwIfAborted()
        made = { id: randomUUID(), path, folder }
        folder = null
        say({ id: made.id })
      } catch (error) {
        if (controller.signal.aborted) return
        if (response.headersSent) say({ error: error.message })
        else reply(response, 400, error.message)
      } finally {
        if (folder) await rm(folder, { recursive: true, force: true })
        job = null
        response.end()
      }
    })()
    return mine.finished
  }

  async function give (response, id) {
    if (!made || made.id !== id) return reply(response, 404, 'That video is not here')
    // Taken at once, so a second ask cannot be reading the file while the first clears it away.
    const taken = made
    made = null
    try {
      const { size } = await stat(taken.path)
      response.writeHead(200, { 'content-type': 'video/mp4', 'content-length': size, 'cache-control': 'no-store' })
      await pipeline(createReadStream(taken.path), response)
    } catch {
      // The page went away. A reply that was begun and cannot be finished is cut off, since the page would wait for the rest.
      response.destroy()
    }
    await rm(taken.folder, { recursive: true, force: true })
  }

  return {
    async handle (request, response) {
      const origins = new Set(['127.0.0.1', 'localhost', '[::1]'].map(host => `http://${host}:${request.socket.localPort}`))
      const own = `http://${request.headers.host}`
      // A browser sends no Origin with a GET to its own server, so there the site it came from is asked about instead.
      const from = request.method === 'POST' ? request.headers.origin === own : request.headers['sec-fetch-site'] === 'same-origin'
      if (!LOCAL.has(request.socket.remoteAddress) || !origins.has(own) || !from) return reply(response, 403, 'Making a video requires a local Jiggy studio')
      const url = new URL(request.url, own)
      if (request.method === 'POST' && url.pathname === VIDEO_PATH) return make(request, response, url)
      if (request.method === 'GET' && url.pathname === VIDEO_PATH) {
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ makesVideo: true }))
        return
      }
      if (request.method === 'GET' && url.pathname.startsWith(`${VIDEO_PATH}/`)) return give(response, url.pathname.slice(VIDEO_PATH.length + 1))
      reply(response, 405, 'Making a video requires POST')
    },
    async close () {
      job?.controller.abort()
      await job?.finished
      await discard()
    }
  }
}

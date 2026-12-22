// src/host/LocalModelProxy.js
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const MAX_BODY_BYTES = 4 * 1024 * 1024
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const DEFAULT_MODEL_URL = 'http://127.0.0.1:8081'

function reply (response, status, message) {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  response.end(message)
}

/** Forward only same-origin studio requests to the configured loopback server. */
export function createLocalModelProxy (endpoint = DEFAULT_MODEL_URL) {
  const url = new URL(endpoint)
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || !['/', '/v1', '/v1/'].includes(url.pathname)) {
    throw new Error('JIGGY_MODEL_URL must be an HTTP loopback origin, optionally ending in /v1')
  }
  const target = new URL('/v1/chat/completions', url)

  return async function proxy (request, response) {
    const port = request.socket.localPort
    const origins = new Set(['127.0.0.1', 'localhost', '[::1]'].map(host => `http://${host}:${port}`))
    const origin = `http://${request.headers.host}`
    if (!LOCAL.has(request.socket.remoteAddress) || !origins.has(origin) || request.headers.origin !== origin) {
      return reply(response, 403, 'Chat requires a local Jiggy studio')
    }
    if (request.method !== 'POST') return reply(response, 405, 'Chat requires POST')
    if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
      return reply(response, 415, 'Chat requires JSON')
    }
    const controller = new AbortController()
    response.once('close', () => controller.abort())
    try {
      const chunks = []
      let size = 0
      for await (const chunk of request) {
        size += chunk.length
        if (size > MAX_BODY_BYTES) return reply(response, 413, 'Chat request exceeds 4 MiB')
        chunks.push(chunk)
      }
      const upstream = await fetch(target, {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: Buffer.concat(chunks)
      })
      response.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type')?.includes('text/event-stream')
          ? 'text/event-stream' : 'application/json',
        'cache-control': 'no-store'
      })
      if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), response)
      else response.end()
    } catch (error) {
      if (controller.signal.aborted) return
      if (response.headersSent) response.destroy(error)
      else reply(response, 502, `Could not reach the local model server at ${url.origin}`)
    }
  }
}

// src/mcp/FreesoundService.js
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ok, failed } from './tools/Result.js'
import { freesoundPreviewUrl } from './FreesoundPreview.js'

const SERVICE_IRI = 'https://github.com/danja/freesound-mcp-server'
const LIMIT = 10
const QUERY_MAX = 200
const LICENSES = new Set([
  'https://creativecommons.org/publicdomain/zero/1.0/',
  'https://creativecommons.org/licenses/by/3.0/',
  'https://creativecommons.org/licenses/by/4.0/'
])

function previewOf (sound) {
  for (const key of ['preview-hq-ogg', 'preview-hq-mp3']) {
    const url = freesoundPreviewUrl(sound.preview_urls?.[key])
    if (url) return url
  }
  return null
}

function candidate (sound) {
  if (!Number.isSafeInteger(sound?.id) || sound.id <= 0 ||
      typeof sound.name !== 'string' || typeof sound.uploader !== 'string') return []
  const license = String(sound.license_url).replace(/^http:/, 'https:')
  if (!LICENSES.has(license)) return []
  return [{
    id: sound.id,
    title: sound.name,
    author: sound.uploader,
    durationSeconds: Number.isFinite(sound.duration_seconds) ? sound.duration_seconds : null,
    source: `https://freesound.org/s/${sound.id}/`,
    license,
    attribution: typeof sound.attribution === 'string' ? sound.attribution : null,
    preview: previewOf(sound)
  }]
}

/** Search permission is granted by configuring one local MCP endpoint. */
export function freesoundSearchTool (endpoint, { timeoutMs }) {
  const url = new URL(endpoint)
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('JIGGY_FREESOUND_MCP_URL needs an HTTP loopback address without credentials or URL parameters')
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error('Freesound search needs a timeout')
  return {
    name: 'freesound_search',
    description: 'Search the configured Freesound service for CC0 and CC BY sounds. Returns source, author, licence, attribution and preview links. Sends the search text to Freesound.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: QUERY_MAX },
        limit: { type: 'integer', minimum: 1, maximum: LIMIT },
        minSeconds: { type: 'number', minimum: 0 },
        maxSeconds: { type: 'number', exclusiveMinimum: 0 }
      },
      required: ['query']
    },
    async handler ({ query, limit = LIMIT, minSeconds, maxSeconds } = {}, { signal } = {}) {
      if (typeof query !== 'string' || !query.trim() || query.length > QUERY_MAX ||
          !Number.isInteger(limit) || limit < 1 || limit > LIMIT) {
        return failed('Supply search text of up to 200 characters and a limit from 1 to 10')
      }
      if ((minSeconds !== undefined && (!Number.isFinite(minSeconds) || minSeconds < 0)) ||
          (maxSeconds !== undefined && (!Number.isFinite(maxSeconds) || maxSeconds <= 0 || maxSeconds < (minSeconds ?? 0)))) {
        return failed('Supply a valid duration range in seconds')
      }
      const deadline = AbortSignal.timeout(timeoutMs)
      const cancel = signal ? AbortSignal.any([signal, deadline]) : deadline
      const client = new Client({ name: 'jiggy-freesound', version: '0.1.0' })
      const transport = new StreamableHTTPClientTransport(url, {
        fetch: (resource, options) => fetch(resource, {
          ...options,
          redirect: 'error',
          signal: options?.signal ? AbortSignal.any([cancel, options.signal]) : cancel
        })
      })
      try {
        await client.connect(transport, { signal: cancel })
        const reply = await client.callTool({
          name: 'search_sounds',
          arguments: {
            query: query.trim(), max_results: limit, licenses: ['cc0', 'by'],
            ...(minSeconds === undefined ? {} : { min_duration: minSeconds }),
            ...(maxSeconds === undefined ? {} : { max_duration: maxSeconds })
          }
        }, undefined, { signal: cancel })
        const output = reply.structuredContent ?? JSON.parse(reply.content.find(part => part.type === 'text')?.text ?? 'null')
        if (reply.isError || !Array.isArray(output?.sounds)) return failed('The Freesound service could not complete the search')
        return ok({ service: SERVICE_IRI, sounds: output.sounds.slice(0, limit).flatMap(candidate) })
      } catch {
        if (deadline.aborted) return failed('Freesound search timed out')
        if (signal?.aborted) return failed('Freesound search was cancelled')
        return failed('Could not search through the configured Freesound MCP service')
      } finally {
        try {
          if (transport.sessionId && !cancel.aborted) await transport.terminateSession()
        } catch { /* The sidecar may already have closed its session. */ }
        await client.close()
      }
    }
  }
}

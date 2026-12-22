// src/mcp/FreesoundImport.js
import { freesoundPreviewUrl } from './FreesoundPreview.js'
import { failed } from './tools/Result.js'

const MAX_BYTES = 4 * 1024 * 1024
const EXTENSIONS = new Map([
  ['audio/ogg', 'ogg'], ['application/ogg', 'ogg'],
  ['audio/mpeg', 'mp3'], ['audio/wav', 'wav']
])

export function freesoundImportTool (findSound, deliver, { fetchPreview, timeoutMs }) {
  let busy = false
  return {
    name: 'freesound_import',
    description: 'Download the public preview of a result from the latest Freesound search, add it as a clip, and retain its credits with the session. Requires the current revision.',
    inputSchema: {
      type: 'object',
      properties: {
        soundId: { type: 'integer', minimum: 1 },
        trackId: { type: 'string' },
        startBeat: { type: 'number', minimum: 0 },
        expectedRevision: { type: 'integer', minimum: 0 }
      },
      required: ['soundId', 'trackId', 'startBeat', 'expectedRevision']
    },
    async handler ({ soundId, trackId, startBeat, expectedRevision } = {}, { signal, by } = {}) {
      if (busy) return failed('Another Freesound import is running')
      if (typeof trackId !== 'string' || !trackId || !Number.isFinite(startBeat) || startBeat < 0 ||
          !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return failed('Supply a track, start beat and current revision')
      const sound = findSound(soundId, by)
      const url = freesoundPreviewUrl(sound?.preview)
      if (!url) return failed('Choose a sound with a preview from the latest Freesound search')
      const timeout = AbortSignal.timeout(timeoutMs)
      const cancel = signal ? AbortSignal.any([signal, timeout]) : timeout
      busy = true
      try {
        const response = await fetchPreview(url, { signal: cancel, redirect: 'error' })
        const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
        const extension = EXTENSIONS.get(type)
        if (!response.ok || !response.body || !extension || Number(response.headers.get('content-length')) > MAX_BYTES) {
          await response.body?.cancel()
          return failed('Freesound did not supply a supported preview under 4 MiB')
        }
        const chunks = []
        let length = 0
        for await (const chunk of response.body) {
          length += chunk.byteLength
          if (length > MAX_BYTES) return failed('Freesound preview exceeds 4 MiB')
          chunks.push(chunk)
        }
        cancel.throwIfAborted()
        if (!length) return failed('Freesound returned an empty preview')
        return await deliver({
          sound, trackId, startBeat, expectedRevision, extension, type,
          data: Buffer.concat(chunks).toString('base64')
        }, by)
      } catch {
        if (timeout.aborted) return failed('Freesound preview download timed out')
        if (signal?.aborted) return failed('Freesound import cancelled')
        return failed('Could not download the Freesound preview')
      } finally { busy = false }
    }
  }
}

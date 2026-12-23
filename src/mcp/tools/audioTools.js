// src/mcp/tools/audioTools.js
import { ok, failed } from './Result.js'

/** What track_render's modes are, in the order an agent should consider them. web/app/Bounce.js names the same ones. */
export const RENDER_MODES = Object.freeze(['freeze', 'unfreeze', 'replace', 'adjacent', 'consolidate'])

export function audioTools ({ dispatcher, comparison, exportStems, exportMix, renderTrack, by }) {
  return [
    {
      name: 'audio_measure',
      description: 'Measure the selected track and stereo master over a beat range in one offline pass, including peak, RMS, silence and full-scale samples. Use audio_compare for before and after comparisons.',
      inputSchema: {
        type: 'object',
        properties: {
          trackId: { type: 'string' },
          fromBeat: { type: 'number', minimum: 0 },
          toBeat: { type: 'number', minimum: 0 },
          expectedRevision: { type: 'integer' }
        },
        required: ['trackId', 'fromBeat', 'toBeat']
      },
      async handler (options) {
        if (!comparison) return failed('Audio measurement requires the Jiggy studio')
        try { return ok(await comparison.measure(options)) } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'audio_compare',
      description: 'Compare the current mix with either an absolute linear gain or grouped setTrackChannel changes offline. ' +
        'Measure trackId and master over up to 120 seconds ending within the first 600 seconds. Check variation before interpreting peak/RMS dB differences. ' +
        'Audition with previewId. After acceptance use graph_apply_changes with the returned changes and revision as expectedRevision.',
      inputSchema: {
        type: 'object',
        properties: {
          trackId: { type: 'string' }, gain: { type: 'number', minimum: 0 },
          changes: {
            type: 'array', minItems: 1,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                op: { type: 'string', enum: ['setTrackChannel'] }, track: { type: 'string' },
                gain: { type: 'number', minimum: 0 }, pan: { type: 'number', minimum: -1, maximum: 1 },
                muted: { type: 'boolean' }, soloed: { type: 'boolean' }
              },
              required: ['op', 'track']
            }
          },
          fromBeat: { type: 'number', minimum: 0 }, toBeat: { type: 'number', minimum: 0 },
          expectedRevision: { type: 'integer' }
        },
        required: ['trackId', 'fromBeat', 'toBeat'],
        oneOf: [{ required: ['gain'] }, { required: ['changes'] }]
      },
      async handler (input) {
        if (!comparison) return failed('Audio comparison requires the Jiggy studio')
        try { return ok(await comparison.compare(input)) } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'audio_preview',
      description: 'Play the before or after master from audio_compare using its previewId. Stop playback with stop, or cancel the comparison and discard previews with cancel.',
      inputSchema: {
        type: 'object',
        properties: {
          previewId: { type: 'string' },
          action: { type: 'string', enum: ['before', 'after', 'stop', 'cancel'] }
        },
        required: ['action']
      },
      async handler (input) {
        if (!comparison) return failed('Audio preview requires the Jiggy studio')
        try {
          comparison.audition(input)
          return ok({ action: input.action })
        } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'track_render',
      description: 'Render a track to an audio clip in the project, as one undo step. freeze replaces its plugins with the audio to save processing, and unfreeze ' +
        'brings them back as they were. replace is freeze for good: undo is the only way back. adjacent puts the audio on a new track below and mutes the original. ' +
        'consolidate joins the audio clips inside the enabled loop range into one. Fails if the project is edited while it renders, so say you are doing it when others are working.',
      inputSchema: {
        type: 'object',
        properties: {
          trackId: { type: 'string' },
          mode: { type: 'string', enum: RENDER_MODES },
          expectedRevision: { type: 'integer' }
        },
        required: ['trackId', 'mode']
      },
      async handler ({ trackId, mode, expectedRevision } = {}) {
        if (!renderTrack) return failed('Rendering a track requires the Jiggy studio')
        if (!RENDER_MODES.includes(mode)) return failed(`mode is one of ${RENDER_MODES.join(', ')}: ${mode}`)
        try {
          const result = await renderTrack({ trackId, mode, expectedRevision, through: dispatcher, by })
          if (!result) return failed('The person at the page cancelled the render')
          const { clipId, seconds } = result
          return ok({ mode, trackId: result.trackId, ...(clipId ? { clipId, seconds } : {}), revision: dispatcher.revision })
        } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'audio_export_mix',
      description: 'Render the stereo mix of the whole project, time selection, or a named region and download a WAV in the paired browser.',
      inputSchema: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['project', 'loop', 'region'] },
          regionId: { type: 'string' },
          expectedRevision: { type: 'integer' }
        }
      },
      async handler (options = {}) {
        if (!exportMix) return failed('Mix export requires the Jiggy studio')
        try {
          const result = await exportMix({ ...options, by })
          if (!result) return failed('Mix export cancelled')
          const { name, bytes, revision, frames, sampleRate, levels } = result
          return ok({ name, byteLength: bytes.byteLength, revision, frames, sampleRate, levels })
        } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'audio_export_stems',
      description: 'Render tracks to a ZIP of WAV stems, taken at the fader and before the master, and request a download in the paired browser. Without trackIds they are the tracks ' +
        'that play straight to the master and are not muted, which add up to the mix: a bus holds what feeds it. Returns the filename, the entry names, any track that was silent and so left out, and the revision.',
      inputSchema: {
        type: 'object',
        properties: { trackIds: { type: 'array', minItems: 1, items: { type: 'string' } }, expectedRevision: { type: 'integer' } }
      },
      async handler ({ trackIds, expectedRevision } = {}) {
        if (!exportStems) return failed('Stem export requires the Jiggy studio')
        try {
          return ok(await exportStems({ trackIds, expectedRevision }))
        } catch (error) { return failed(error.message) }
      }
    }
  ]
}

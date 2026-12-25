// src/mcp/tools/audioTools.js
import { ok, failed } from './Result.js'

/** What track_render's modes are, in the order an agent should consider them. web/app/Bounce.js names the same ones. */
export const RENDER_MODES = Object.freeze(['freeze', 'unfreeze', 'replace', 'adjacent', 'consolidate'])

/** The longest passage levels_read listens to, well inside the time the bridge allows a call. */
export const LEVELS_SECONDS = Object.freeze({ usual: 3, most: 20 })

export function audioTools ({ dispatcher, comparison, readLevels, exportStems, exportMix, renderTrack, by }) {
  return [
    {
      name: 'levels_read',
      description: 'Read the live levels of every track and bus and of the master at once, as they are playing now: peak and RMS in dBFS for each side and both, ' +
        'left to right correlation, and full-scale samples, over the last seconds heard. The master also has its loudness in LUFS and true peak since it began to play. Call transport_play first; a piece that has just started is listened to until ' +
        'the time asked for has been heard. playing false means the piece was stopped, so silence says nothing. For an exact passage by beats use audio_measure.',
      inputSchema: {
        type: 'object',
        properties: {
          seconds: { type: 'number', exclusiveMinimum: 0, maximum: LEVELS_SECONDS.most, description: `How long to measure over, ${LEVELS_SECONDS.usual} when left out` },
          trackIds: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'Only these tracks. The master is always included' }
        }
      },
      async handler ({ seconds = LEVELS_SECONDS.usual, trackIds } = {}) {
        if (!readLevels) return failed('Live levels require the Jiggy studio')
        if (!(Number.isFinite(seconds) && seconds > 0 && seconds <= LEVELS_SECONDS.most)) return failed(`seconds is above 0 and at most ${LEVELS_SECONDS.most}: ${seconds}`)
        if (trackIds !== undefined && !(Array.isArray(trackIds) && trackIds.length > 0)) return failed('trackIds is a list of at least one track id')
        try { return ok(await readLevels({ seconds, trackIds })) } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'audio_measure',
      description: 'Measure every track and bus, or those named, and the stereo master over a beat range in one offline render: peak and RMS for each side and both, ' +
        'left to right correlation, RMS by frequency band (sub below 60 Hz, bass to 250, lowMid to 500, mid to 2000, highMid to 6000, high above), loudness in LUFS and true peak, silence and full-scale samples. ' +
        'Ask for all the tracks at once and not one by one, since each call renders the piece again. Use audio_compare for before and after comparisons.',
      inputSchema: {
        type: 'object',
        properties: {
          trackId: { type: 'string', description: 'One track, returned as track' },
          trackIds: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'Several, returned as tracks. All of them when this and trackId are left out' },
          fromBeat: { type: 'number', minimum: 0 },
          toBeat: { type: 'number', minimum: 0 },
          expectedRevision: { type: 'integer' }
        },
        required: ['fromBeat', 'toBeat']
      },
      async handler (options) {
        if (!comparison) return failed('Audio measurement requires the Jiggy studio')
        try { return ok(await comparison.measure(options)) } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'audio_compare',
      description: 'Compare the current mix with either an absolute linear gain or grouped setTrackChannel changes offline. ' +
        'Measure trackId and master over up to 120 seconds ending within the first 600 seconds. Check variation before interpreting the differences in peak and RMS (dB) and integrated loudness (LU). ' +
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
      description: 'Play the before or after master from audio_compare using its previewId. With matchLoudness the louder of the two is turned down to the other, ' +
        'so that neither sounds better only for being louder; without it each is at the level the mix would have. Stop playback with stop, or cancel the comparison and discard previews with cancel.',
      inputSchema: {
        type: 'object',
        properties: {
          previewId: { type: 'string' },
          action: { type: 'string', enum: ['before', 'after', 'stop', 'cancel'] },
          matchLoudness: { type: 'boolean', description: 'Play both as loud as the quieter one. False when left out' }
        },
        required: ['action']
      },
      async handler (input) {
        if (!comparison) return failed('Audio preview requires the Jiggy studio')
        try {
          if (input.matchLoudness !== undefined && typeof input.matchLoudness !== 'boolean') return failed('matchLoudness is true or false')
          return ok({ action: input.action, ...comparison.audition(input) })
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
      description: 'Render the stereo mix of the whole project, time selection, or a named region and download a WAV in the paired browser. The result has its levels, with integrated loudness in LUFS and true peak.',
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

// src/mcp/tools/audioTools.js
import { FILE_PATTERN, WILDCARDS } from '../../host/FileNames.js'
import { BIT_DEPTHS, EXPORT_FORMAT, FILE_TYPES, MOST_TAIL_SECONDS, NORMALIZE, SAMPLE_RATES } from '../../engine/ExportFormat.js'
import { ok, failed } from './Result.js'

/** What track_render's modes are, in the order an agent should consider them. web/app/Bounce.js names the same ones. */
export const RENDER_MODES = Object.freeze(['freeze', 'unfreeze', 'replace', 'adjacent', 'consolidate'])

/** The longest passage levels_read listens to, well inside the time the bridge allows a call. */
export const LEVELS_SECONDS = Object.freeze({ usual: 3, most: 20 })

/** How a file is written, as the options of a tool (src/engine/ExportFormat.js). */
const FORMAT_PROPERTIES = {
  fileType: { type: 'string', enum: [...FILE_TYPES], description: `${EXPORT_FORMAT.fileType} when left out. flac holds the same samples in fewer bytes, and aiff the same ones for a program that wants it, both at 16 or 24 bits` },
  bitDepth: { type: 'integer', enum: [...BIT_DEPTHS], description: `${EXPORT_FORMAT.bitDepth} when left out. 32 is float, for wav, which holds peaks above full scale` },
  dither: { type: 'boolean', description: 'For 16 bits only: a faint steady hiss in place of the error of rounding' },
  sampleRate: { type: 'integer', enum: [...SAMPLE_RATES], description: 'Converted after the render. The rate the project plays at when left out' },
  channels: { type: 'integer', enum: [1, 2], description: '1 is both sides averaged' },
  normalize: { type: 'string', enum: [...NORMALIZE], description: 'loudness brings it to targetLufs and peak brings its true peak to ceilingDbTP, with one gain for the whole file and no limiter' },
  targetLufs: { type: 'number', minimum: -40, maximum: -5, description: `For loudness: ${EXPORT_FORMAT.targetLufs} when left out` },
  ceilingDbTP: { type: 'number', minimum: -20, maximum: 0, description: `The highest true peak that normalize may give: ${EXPORT_FORMAT.ceilingDbTP} when left out` },
  tailSeconds: { type: 'number', minimum: 0, maximum: MOST_TAIL_SECONDS, description: `How long effects ring out after the end of the whole project, ${EXPORT_FORMAT.tailSeconds} when left out` }
}

const { tailSeconds, ...FILE_FORMAT } = FORMAT_PROPERTIES

/** Stems keep their levels, or they would not add up to the mix. */
const { normalize, targetLufs, ceilingDbTP, ...STEM_FORMAT } = FORMAT_PROPERTIES

export function audioTools ({ dispatcher, comparison, readLevels, listAudio, exportStems, stemsToClips, exportMix, exportBatch, renderTrack, by }) {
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
      name: 'audio_list',
      description: 'Every audio file of the project, those no clip plays first: a recording stays in the project when its clip is deleted, and is found here. Each has its source, which clip_add_audio takes to put it on a track, ' +
        'its name, seconds and bytes (null when it is not in the project file), when it was added, and the ids of the clips that play it. problem says why one cannot be played. Reading many long files for the first time takes a while.',
      inputSchema: { type: 'object', properties: {} },
      async handler () {
        if (!listAudio) return failed('The list of audio files requires the Jiggy studio')
        try { return ok(await listAudio()) } catch (error) { return failed(error.message) }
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
      name: 'stems_to_clips',
      description: 'Render tracks to audio clips in the project, each on a new track below its original, which is muted and kept. The mix sounds the same. One undo step. Without trackIds ' +
        'they are the tracks that play straight to the master and are not muted, as for audio_export_stems. Returns the new tracks and clips, and any track that was silent and so left out. ' +
        'Use track_render with freeze to save processing: the originals keep running here. Fails if the project is edited while it renders, or if a track is soloed.',
      inputSchema: {
        type: 'object',
        properties: { trackIds: { type: 'array', minItems: 1, items: { type: 'string' } }, expectedRevision: { type: 'integer' } }
      },
      async handler ({ trackIds, expectedRevision } = {}) {
        if (!stemsToClips) return failed('Rendering stems requires the Jiggy studio')
        try {
          const result = await stemsToClips({ trackIds, expectedRevision, through: dispatcher, by })
          if (!result) return failed('The person at the page cancelled the render')
          return ok({ ...result, revision: dispatcher.revision })
        } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'audio_export_mix',
      description: 'Render the stereo mix of the whole project, time selection, or a named region and download a WAV, FLAC or AIFF in the paired browser. Without options it is a 16 bit stereo WAV at the level of the mix. The result has the levels of the file, with integrated loudness in LUFS and true peak, ' +
        'the gainDb that normalize gave it, and shortByDb, how far under targetLufs the peak ceiling kept it.',
      inputSchema: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['project', 'loop', 'region'] },
          regionId: { type: 'string' },
          expectedRevision: { type: 'integer' },
          ...FORMAT_PROPERTIES
        }
      },
      async handler ({ scope, regionId, expectedRevision, ...format } = {}) {
        if (!exportMix) return failed('Mix export requires the Jiggy studio')
        try {
          const result = await exportMix({ scope, regionId, expectedRevision, format, by })
          if (!result) return failed('Mix export cancelled')
          const { bytes, ...rest } = result
          return ok({ ...rest, byteLength: bytes.byteLength })
        } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'audio_export_several',
      description: 'Render several WAV, FLAC or AIFF files and download them in one ZIP in the paired browser: each of parts, of each of sources, named by pattern. Quicker than one export each, since every source is rendered once and cut. ' +
        'The options for the file are those of audio_export_mix. normalize sets each file of the mix by itself and leaves tracks as they leave their faders. Returns each file with its length and levels, and in silent the names of those of a track with no sound there, which are left out.',
      inputSchema: {
        type: 'object',
        properties: {
          parts: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'Region ids, project for the whole of it and loop for the time selection. Every region when left out' },
          sources: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'mix, and track ids. The mix when left out' },
          pattern: { type: 'string', description: `The name of each file, without its ending. A slash makes a folder. ${FILE_PATTERN} when left out. ${Object.entries(WILDCARDS).map(([w, means]) => `${w} is ${means}`).join(', ')}` },
          fileFormats: {
            type: 'array',
            description: 'Files written otherwise than the rest, each named by its part and source, with only the options that are different',
            items: {
              type: 'object', additionalProperties: false, required: ['part', 'source', 'format'],
              properties: { part: { type: 'string' }, source: { type: 'string' }, format: { type: 'object', additionalProperties: false, properties: FILE_FORMAT } }
            }
          },
          expectedRevision: { type: 'integer' },
          ...FORMAT_PROPERTIES
        }
      },
      async handler ({ parts, sources, pattern, fileFormats, expectedRevision, ...format } = {}) {
        if (!exportBatch) return failed('Exporting files requires the Jiggy studio')
        try {
          const result = await exportBatch({ parts, sources, pattern, fileFormats, expectedRevision, format, by })
          return result ? ok(result) : failed('The person at the page cancelled the export')
        } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'audio_export_stems',
      description: 'Render tracks to a ZIP of stems, a WAV, FLAC or AIFF each, taken at the fader and before the master, and request a download in the paired browser. Without trackIds they are the tracks ' +
        'that play straight to the master and are not muted, which add up to the mix: a bus holds what feeds it. Returns the filename, the entry names, any track that was silent and so left out, the revision, and in overFullScale the files whose loudest peaks are cut off, which bitDepth 32 avoids.',
      inputSchema: {
        type: 'object',
        properties: { trackIds: { type: 'array', minItems: 1, items: { type: 'string' } }, expectedRevision: { type: 'integer' }, ...STEM_FORMAT }
      },
      async handler ({ trackIds, expectedRevision, ...format } = {}) {
        if (!exportStems) return failed('Stem export requires the Jiggy studio')
        try {
          return ok(await exportStems({ trackIds, expectedRevision, format }))
        } catch (error) { return failed(error.message) }
      }
    }
  ]
}

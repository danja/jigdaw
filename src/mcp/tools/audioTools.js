// src/mcp/tools/audioTools.js
import { ok, failed } from './Result.js'

export function audioTools (comparison, exportStems) {
  return [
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
      name: 'audio_export_stems',
      description: 'Render the studio tracks to a ZIP of WAV stems and request a download in the paired browser. Returns the filename, entry names and rendered revision.',
      inputSchema: { type: 'object', properties: { expectedRevision: { type: 'integer' } } },
      async handler ({ expectedRevision } = {}) {
        if (!exportStems) return failed('Stem export requires the Jiggy studio')
        try {
          return ok(await exportStems({ expectedRevision }))
        } catch (error) { return failed(error.message) }
      }
    }
  ]
}

// src/mcp/FreesoundPreview.js

export const PLAY_FREESOUND_PREVIEW = 'bridge_freesound_preview'
export const IMPORT_FREESOUND_SAMPLE = 'bridge_freesound_import'

/** Only HTTPS previews served by Freesound may become a media source. */
export function freesoundPreviewUrl (value) {
  try {
    const url = new URL(value)
    if (url.origin === 'https://cdn.freesound.org' && !url.username && !url.password) return url.href
  } catch { /* Missing or malformed preview URL. */ }
  return null
}

export function freesoundPreviewTool (findSound, callTab) {
  return {
    name: 'freesound_preview',
    description: 'Play a Freesound result from the latest search in the paired Jiggy browser, or stop that preview. Does not edit the project.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['play', 'stop'] },
        soundId: { type: 'integer', minimum: 1 }
      },
      required: ['action']
    },
    async handler ({ action, soundId } = {}, { by } = {}) {
      if (action === 'stop') return callTab(PLAY_FREESOUND_PREVIEW, { action }, by)
      if (action !== 'play') return { ok: false, error: 'Choose play or stop' }
      const sound = findSound(soundId, by)
      if (!sound?.preview) return { ok: false, error: 'Choose a sound with a preview from the latest Freesound search' }
      return callTab(PLAY_FREESOUND_PREVIEW, { action, sound }, by)
    }
  }
}

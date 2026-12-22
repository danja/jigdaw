// web/app/FreesoundPreview.js
import { freesoundPreviewUrl } from '../../src/mcp/FreesoundPreview.js'

export function createFreesoundPlayer ({ audio, section, label, timeoutMs }) {
  let generation = 0

  function stop () {
    generation++
    if (section.hidden) return
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    section.hidden = true
    label.textContent = ''
  }

  async function call ({ action, sound } = {}) {
    if (action === 'stop') {
      stop()
      return { ok: true, action }
    }
    const url = freesoundPreviewUrl(sound?.preview)
    if (action !== 'play' || !url) return { ok: false, error: 'Expected a Freesound preview' }
    stop()
    const request = generation
    label.textContent = `${sound.title} by ${sound.author}`
    section.hidden = false
    const details = section.closest('details')
    if (details) details.open = true
    audio.src = url
    let timer
    try {
      const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Preview did not start in time')), timeoutMs)
      })
      await Promise.race([audio.play(), timeout])
      if (request === generation) return { ok: true, action, soundId: sound.id }
    } catch (error) {
      if (request === generation && error.name === 'NotAllowedError') {
        return { ok: false, error: 'The browser blocked autoplay. Press Play in the Freesound preview player.' }
      }
      if (request === generation) {
        stop()
        return { ok: false, error: `Could not play the Freesound preview. ${error.message}` }
      }
    } finally {
      clearTimeout(timer)
    }
    return { ok: false, error: 'Freesound preview was stopped or replaced' }
  }

  return { call, stop }
}

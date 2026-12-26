// web/app/Visuals.js
//
// Pictures that move with the music, in a small window over the page that can fill the screen, and a video of the piece with them. Off
// until somebody opens it, and nothing is drawn or measured while it is closed or the tab is hidden. It reads the meter's analyser on
// what is heard, and touches neither the sound nor the project.
import { createVisualiser } from '../../src/visual/Visualiser.js'
import { createListener, WINDOW } from '../../src/visual/Listener.js'
import { LOOKS } from '../../src/visual/Looks.js'
import { SHAPES, shaped } from '../../src/visual/Shapes.js'
import { encodeWav } from '../../src/host/Wav.js'
import { VIDEO_PATH } from '../../src/visual/VideoPath.js'
import { createVisualsWindow } from './VisualsWindow.js'
import { choosePlace } from './SavePlace.js'

// The sizes a picture is drawn at, largest first. A machine that cannot keep up with one is given the next.
const SIZES = [[960, 540], [640, 360], [480, 270], [320, 180]]
const SMALL = 1
const FRAME_SECONDS = 1 / 30
// The page has notes to schedule and a pointer to follow, so a picture may take this much of each frame and no more.
const ALLOWED_MS = 12

/** A new pattern: any whole number, so the same one can be asked for again. */
const anySeed = () => Math.floor(Math.random() * 1e6)

export function createVisuals (ctx, { download, fetch = (...args) => globalThis.fetch(...args) }) {
  const { document, $, log } = ctx
  const window = document.defaultView
  const panel = createVisualsWindow(document)
  const own = name => panel.querySelector(`#visuals-${name}`)
  const canvas = own('canvas')
  const status = own('status')
  const drawing = canvas.getContext('2d')
  const samples = new Float32Array(WINDOW)
  let seed = anySeed()
  let size = SMALL
  let visualiser = null
  let listener = null
  let image = null
  let last = null
  let running = false
  let spent = { frames: 0, ms: 0 }
  let making = null
  let canExport = null

  const look = () => own('look').value
  const shape = () => own('shape').value
  const videoUrl = (rest = '') => new URL(`${VIDEO_PATH.slice(1)}${rest}`, document.baseURI)

  function showExport () {
    own('export').hidden = canExport !== true || making !== null
    own('cancel').hidden = making === null
    own('shape-choice').hidden = canExport !== true
    own('note').hidden = canExport !== false
  }

  /** Start a picture at the present size, look and seed, carrying on from `after` when there is one. */
  function begin (after = null) {
    // The screen has its own shape. In the window it is the video's, so what is seen is what is made.
    const [width, height] = document.fullscreenElement === panel ? SIZES[size] : shaped(shape(), SIZES[size])
    image = drawing.createImageData(width, height)
    visualiser = createVisualiser({ width, height, look: look(), seed, after })
    spent = { frames: 0, ms: 0 }
  }

  function frame (now) {
    if (!running) return
    window.requestAnimationFrame(frame)
    if (last === null) { last = now; return }
    const since = (now - last) / 1000
    // A little under, or a screen that is a hair fast would be drawn every third time and not every second.
    if (since < FRAME_SECONDS * 0.95) return
    last = now
    if (ctx.analyser) {
      listener ??= createListener({ sampleRate: ctx.analyser.context.sampleRate })
      ctx.analyser.getFloatTimeDomainData(samples)
    }
    // Before there is any sound there is silence to draw, which is dark and still.
    const dt = Math.min(0.1, since)
    const began = window.performance.now()
    visualiser.frame((listener ??= createListener({ sampleRate: 48000 })).hear(samples, dt), dt, image.data)
    // Here and not when the size is chosen, since it blanks the canvas and there is only now something to put on it.
    if (canvas.width !== image.width) { canvas.width = image.width; canvas.height = image.height }
    drawing.putImageData(image, 0, 0)
    spent.frames += 1
    spent.ms += window.performance.now() - began
    if (spent.frames === 45) {
      const slow = spent.ms / spent.frames > ALLOWED_MS
      spent = { frames: 0, ms: 0 }
      if (slow && size < SIZES.length - 1) { size += 1; begin(visualiser) }
    }
  }

  const describe = () => canvas.setAttribute('aria-label', `Moving pictures drawn from the sound: ${LOOKS[look()].label}`)

  async function open () {
    if (!panel.hidden) { own('look').focus(); return }
    panel.hidden = false
    $('visuals-open').setAttribute('aria-expanded', 'true')
    begin()
    describe()
    running = true
    last = null
    window.requestAnimationFrame(frame)
    own('look').focus()
    // Only a Jiggy on the person's own computer can make a video. Anywhere else the window says so in the button's place.
    const answer = await fetch(videoUrl()).then(r => (r.ok ? r.json() : null)).catch(() => null)
    canExport = answer?.makesVideo === true
    showExport()
  }

  function close () {
    if (document.fullscreenElement === panel) document.exitFullscreen()
    running = false
    panel.hidden = true
    $('visuals-open').setAttribute('aria-expanded', 'false')
    $('visuals-open').focus()
  }

  async function fill () {
    if (document.fullscreenElement === panel) await document.exitFullscreen()
    else await panel.requestFullscreen()
  }

  /** What the files are called: the piece, the look, and the shape where it is not the usual one. */
  function fileName ({ look, shape }) {
    const title = (ctx.dispatcher.project.label ?? '').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '')
    return `${title || 'jiggy'}-${look}${shape === 'wide' ? '' : `-${shape}`}`
  }

  /**
   * The whole piece with this look, saved as a video and as the WAV it was made from, where the person chooses. The WAV is saved
   * first and stays whatever becomes of the video, which takes minutes. Resolves with the names saved, or null when nothing was chosen,
   * it was cancelled or it failed.
   */
  async function exportFiles () {
    if (making) return null
    making = new AbortController()
    const { signal } = making
    const chosen = { look: look(), seed, shape: shape() }
    const saved = []
    let place = null
    const megabytes = bytes => `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} MB`
    const soFar = () => (saved.length > 0 ? ` ${saved[0]} is ${place.where}.` : '')
    try {
      place = await choosePlace(window, { download, startIn: 'videos' })
      if (!place) return null
      showExport()
      own('cancel').focus()
      status.textContent = 'Rendering the mix…'
      const { buffer, errors } = await ctx.bounce.render({ announce: false, includeLoop: false, signal })
      if (errors.length > 0) throw new Error(errors.join('. '))
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
      const wav = new Blob([encodeWav(channels, buffer.sampleRate)], { type: 'audio/wav' })
      const name = await place.free(fileName(chosen), ['.wav', '.mp4'])
      status.textContent = 'Saving the WAV…'
      await place.save(`${name}.wav`, wav.stream(), wav.type, signal)
      saved.push(`${name}.wav`)
      const url = videoUrl()
      url.search = new URLSearchParams(chosen)
      const response = await fetch(url, { method: 'POST', body: wav, signal })
      if (!response.ok) throw new Error(await response.text())
      const id = await follow(response, buffer.length / buffer.sampleRate)
      const file = await fetch(videoUrl(`/${id}`), { signal })
      if (!file.ok) throw new Error(await file.text())
      status.textContent = 'Saving the video…'
      const size = await place.save(`${name}.mp4`, file.body, 'video/mp4', signal)
      saved.push(`${name}.mp4`)
      status.textContent = `Saved ${name}.mp4 (${megabytes(size)}) and ${name}.wav (${megabytes(wav.size)}) ${place.where}.`
      log(status.textContent, 'ok')
      return saved
    } catch (error) {
      if (signal.aborted) { status.textContent = `Export cancelled.${soFar()}`; return null }
      status.textContent = `The video was not made. ${error.message.replace(/\.?$/, '.')}${soFar()}`
      log(status.textContent, 'error')
      return null
    } finally {
      const held = document.activeElement === own('cancel')
      making = null
      showExport()
      if (held) own('export').focus()
    }
  }

  /** Read how the drawing is going, a line at a time, to the finished video's id. */
  async function follow (response, seconds) {
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let text = ''
    let said = null
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw new Error('Jiggy stopped before the video was finished')
      text += value
      const lines = text.split('\n')
      text = lines.pop()
      for (const line of lines) {
        const told = JSON.parse(line)
        if (told.error) throw new Error(told.error)
        if (told.id) return told.id
        // In tens, since each change is read out.
        const percent = Math.min(100, Math.floor(told.seconds / seconds * 10) * 10)
        if (percent !== said) { said = percent; status.textContent = `Drawing the video, ${percent}%` }
      }
    }
  }

  function mount () {
    const choice = own('look')
    const offer = (select, choices) => select.replaceChildren(...Object.entries(choices).map(([name, { label }]) => {
      const option = document.createElement('option')
      option.value = name
      option.textContent = label
      return option
    }))
    offer(choice, LOOKS)
    offer(own('shape'), SHAPES)
    own('shape').value = 'wide'
    own('shape').addEventListener('change', () => { panel.classList.toggle('tall', shape() !== 'wide'); begin(visualiser) })
    // The calm look where less movement has been asked for. The others can still be chosen.
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    choice.value = Object.keys(LOOKS).find(name => Boolean(LOOKS[name].calm) === still)
    choice.addEventListener('change', () => { visualiser.choose(look()); describe() })
    $('visuals-open').addEventListener('click', () => (panel.hidden ? open() : close()))
    own('close').addEventListener('click', close)
    own('new').addEventListener('click', () => { seed = anySeed(); begin() })
    const filled = () => fill().catch(error => log(`full screen: ${error.message}`, 'error'))
    own('full').addEventListener('click', filled)
    canvas.addEventListener('dblclick', filled)
    own('export').addEventListener('click', exportFiles)
    own('cancel').addEventListener('click', () => making?.abort())
    panel.addEventListener('keydown', event => { if (event.key === 'Escape' && document.fullscreenElement !== panel) { event.stopPropagation(); close() } })
    document.addEventListener('fullscreenchange', () => {
      const full = document.fullscreenElement === panel
      own('full').textContent = full ? 'Leave full screen' : 'Full screen'
      size = full ? 0 : SMALL
      if (running) begin(visualiser)
    })
    // In full screen the controls fade when nothing is happening (web/index.html), and come back at a move or a key.
    let quiet = null
    const stir = () => {
      panel.classList.remove('quiet')
      window.clearTimeout(quiet)
      quiet = window.setTimeout(() => panel.classList.add('quiet'), 3000)
    }
    for (const type of ['pointermove', 'pointerdown', 'keydown', 'focusin']) panel.addEventListener(type, stir)
  }

  return { mount, open, close, exportFiles }
}

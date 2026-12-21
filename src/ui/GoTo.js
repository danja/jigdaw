// src/ui/GoTo.js
//
// Go to a position, as Reaper's Jump to time (Ctrl+J): the person types where, and the playhead goes there. Two forms,
// the two the transport shows: bar and beat ("5", "5.3", "5 . 3", "5.3.50" for half way through the beat, as Reaper
// writes hundredths), and minutes and seconds ("1:20", "1:20.5"), which the tempo map turns into a beat. The parser is
// pure, so what is accepted is tested without a page; the field opens over the readout and gives the focus back.

/**
 * Read `text` as a position. `beatsPerBar` counts the beats in a bar; `beatAtSeconds(s)` is the tempo map's inverse.
 * Returns `{ ok: true, beat }`, or `{ ok: false, message }` saying what a position looks like.
 */
export function parsePosition (text, { beatsPerBar, beatAtSeconds }) {
  if (!(Number.isInteger(beatsPerBar) && beatsPerBar > 0)) throw new Error(`a bar has a whole number of beats: ${beatsPerBar}`)
  if (typeof beatAtSeconds !== 'function') throw new Error('parsePosition needs the tempo map\'s beatAtSeconds')
  const said = String(text ?? '').trim()
  const refuse = why => ({ ok: false, message: `${why}. A position is a bar and beat, like 5.3, or minutes and seconds, like 1:20.5` })
  if (said === '') return refuse('Nothing was typed')

  const clock = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(said)
  if (clock) {
    const seconds = Number(clock[2])
    if (seconds >= 60) return refuse(`${clock[2]} is not a number of seconds under a minute`)
    return { ok: true, beat: beatAtSeconds(Number(clock[1]) * 60 + seconds) }
  }

  const bars = /^(\d+)(?:\s*\.\s*(\d+)(?:\s*\.\s*(\d{1,2}))?)?$/.exec(said)
  if (!bars) return refuse(`"${said}" is not a position`)
  const bar = Number(bars[1])
  const beat = bars[2] === undefined ? 1 : Number(bars[2])
  const hundredths = bars[3] === undefined ? 0 : Number(bars[3].padEnd(2, '0'))
  if (bar < 1) return refuse('Bars are counted from 1')
  if (beat < 1 || beat > beatsPerBar) return refuse(`A bar here has beats 1 to ${beatsPerBar}`)
  return { ok: true, beat: (bar - 1) * beatsPerBar + (beat - 1) + hundredths / 100 }
}

/**
 * Open a field in place of `target` (the readout). Enter goes, through `onGo(beat)`, and closes it; a position that cannot
 * be read keeps the field open, marked invalid, with the reason as its description and through `onError(message)`.
 * Escape or leaving the field cancels, since nothing has moved yet. The focus returns to `target` either way.
 * `reading()` gives `{ beatsPerBar, beatAtSeconds }` at the moment Enter is pressed, so a tempo change meanwhile counts.
 */
export function openGoTo (document, { target, reading, onGo, onError }) {
  for (const [name, fn] of Object.entries({ reading, onGo, onError })) {
    if (typeof fn !== 'function') throw new Error(`openGoTo needs ${name}`)
  }
  const existing = target.parentElement?.querySelector('.goto-field')
  if (existing) { existing.focus(); return existing }
  const field = document.createElement('input')
  field.type = 'text'
  field.className = 'goto-field'
  field.id = 'goto-field'
  field.autocomplete = 'off'
  field.spellcheck = false
  field.placeholder = '5.3 or 1:20'
  field.value = target.textContent.replace(/\s+/g, '')
  const help = document.createElement('span')
  help.id = 'goto-help'
  help.className = 'visually-hidden'
  help.textContent = 'A bar and beat, like 5.3, or minutes and seconds, like 1:20.5. Enter goes there, Escape cancels.'
  field.setAttribute('aria-label', 'Go to a position')
  field.setAttribute('aria-describedby', 'goto-help')
  let done = false
  const close = () => {
    if (done) return
    done = true
    field.remove()
    help.remove()
    target.hidden = false
    target.focus()
  }
  field.addEventListener('keydown', event => {
    // What is typed is the field's, not the page's shortcuts.
    event.stopPropagation()
    if (event.key === 'Escape') { event.preventDefault(); close(); return }
    if (event.key !== 'Enter') return
    event.preventDefault()
    const result = parsePosition(field.value, reading())
    if (!result.ok) {
      field.setAttribute('aria-invalid', 'true')
      help.textContent = result.message
      onError(result.message)
      return
    }
    close()
    onGo(result.beat)
  })
  field.addEventListener('input', () => field.removeAttribute('aria-invalid'))
  field.addEventListener('blur', close)
  target.hidden = true
  target.after(field, help)
  field.focus()
  field.select?.()
  return field
}

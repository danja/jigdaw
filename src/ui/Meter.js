// src/ui/Meter.js
//
// A level meter: bars for the level now, left and right, and beside them the peak of the last moment on
// the louder side, in decibels as text. The bars are for the eye and are hidden from assistive technology, since a stream of lit and
// unlit shapes says nothing; the number is the information, and it is not announced either, because a
// figure that changes sixty times a second would drown everything else. Nothing here is live. A person
// who wants the level reads the number where they are, and a clip is said by a Clip button, which stays until pressed.
import { litBars, readout, createPeakHold } from './MeterModel.js'
import { createClipHold } from './ClipHold.js'

/**
 * `label` names what is measured, for the group's name. `set({ left, right }, nowMs)` is called with
 * the largest absolute sample on each side since the last call; the DOM is touched only when what it shows changes.
 */
export function createMeter (document, { label, bars = 12 } = {}) {
  if (!label) throw new Error('createMeter needs a label')
  const element = document.createElement('div')
  element.className = 'meter-group'
  element.setAttribute('role', 'group')
  element.setAttribute('aria-label', `Level of ${label}`)

  const pair = document.createElement('span')
  pair.className = 'meter-pair'
  pair.setAttribute('aria-hidden', 'true')
  const sides = ['left', 'right'].map(side => {
    const strip = document.createElement('span')
    strip.className = 'meter'
    strip.dataset.side = side
    const cells = Array.from({ length: bars }, () => document.createElement('i'))
    strip.append(...cells)
    pair.append(strip)
    return { side, cells, lit: -1 }
  })

  const number = document.createElement('span')
  number.className = 'meter-readout'
  number.textContent = readout(0)

  // Held until pressed, as the transport bar's is, and drawn only while there is something to clear (a control
  // nobody can use is left out, not shown disabled).
  const clipHold = createClipHold()
  const clip = document.createElement('button')
  clip.type = 'button'
  clip.className = 'meter-clip'
  clip.textContent = 'Clip'
  clip.hidden = true
  clip.setAttribute('aria-label', `${label} clipped. Press to clear`)
  clip.addEventListener('click', () => { clipHold.clear(); clip.hidden = true })

  element.append(pair, number, clip)
  const hold = createPeakHold()
  let shown = number.textContent

  return {
    element,
    set (peaks, nowMs) {
      for (const shownSide of sides) {
        const count = litBars(peaks[shownSide.side], bars)
        if (count === shownSide.lit) continue
        shownSide.lit = count
        // The top two are the hot ones, as on the transport bar's meter.
        shownSide.cells.forEach((cell, i) => { cell.className = i < count ? (i >= bars - 2 ? 'hot' : 'on') : '' })
      }
      const peak = Math.max(peaks.left, peaks.right)
      if (clipHold.update(peak) && clip.hidden) clip.hidden = false
      const text = readout(hold.update(peak, nowMs))
      if (text !== shown) { shown = text; number.textContent = text }
    }
  }
}

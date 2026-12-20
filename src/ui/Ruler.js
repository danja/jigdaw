// src/ui/Ruler.js
//
// The bar numbers above the lanes. It is for the eye only (aria-hidden): the Go to
// bar field and the position readout say the same in words. A click on it cues or
// moves the playhead there. Not a drag, because the loop brace beneath has its own.

export function createRuler (document, { ppb, onSeek = null, snapBeat }) {
  // Kept for as long as the timeline is, and rewritten in place on a redraw.
  const element = document.createElement('div')
  element.className = 'timeline-ruler'
  element.setAttribute('aria-hidden', 'true')
  element.addEventListener('click', e => {
    if (!onSeek) return
    onSeek(Math.max(0, snapBeat((e.clientX - element.getBoundingClientRect().left) / ppb(), e)))
  })

  return {
    element,
    /** `bars` is `[{ bar, start, beatsPerBar }]` (Bars.js `until`), so bars of different lengths are drawn where they fall. */
    draw ({ bars, width }) {
      element.replaceChildren()
      element.style.width = `${width}px`
      // A label every few bars once the shortest bar is too narrow to hold one, so zoomed out
      // the numbers stay readable rather than running together.
      const shortest = Math.min(...bars.map(b => b.beatsPerBar))
      const every = Math.max(1, Math.ceil(40 / (shortest * ppb())))
      for (const b of bars) {
        if (b.bar % every !== 0) continue
        const mark = document.createElement('span')
        mark.style.left = `${b.start * ppb()}px`
        mark.textContent = String(b.bar + 1)
        element.append(mark)
      }
      if (ppb() >= 12) {
        for (const b of bars) {
          for (let beat = 1; beat < b.beatsPerBar; beat++) {
            const tick = document.createElement('i')
            tick.style.left = `${(b.start + beat) * ppb()}px`
            element.append(tick)
          }
        }
      }
    }
  }
}

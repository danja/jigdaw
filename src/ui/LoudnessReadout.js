// src/ui/LoudnessReadout.js
//
// How loud the whole mix is, under the master's fader: short-term and integrated loudness, true peak and how alike the two sides
// are, as words and numbers. Figures only: it holds the mix to no target, and says nothing about whether a service would take it.
// Not announced as they change, for the reason the level meter is not (Meter.js).

const signed = (value, digits) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}`

/** Below this the sides cancel more than they add, so the mix gets quieter in mono. */
const CANCELLING = 0

const ROWS = [
  { key: 'shortTermLufs', term: 'Short-term', title: 'Loudness over the last 3 seconds', text: v => `${v.toFixed(1)} LUFS` },
  { key: 'integratedLufs', term: 'Integrated', title: 'Loudness since Play or Reset, with the quiet parts left out', text: v => `${v.toFixed(1)} LUFS` },
  { key: 'truePeakDbTP', term: 'True peak', title: 'The highest level since Play or Reset, between samples too', text: v => `${signed(v, 1)} dBTP` },
  {
    key: 'correlation',
    term: 'Correlation',
    title: 'How alike left and right are: 1 is mono, 0 unrelated, below 0 they cancel in mono',
    text: v => `${signed(v, 2)}${v < CANCELLING ? ' cancels in mono' : ''}`
  }
]

export function createLoudnessReadout (document, { onReset }) {
  if (typeof onReset !== 'function') throw new Error('createLoudnessReadout needs onReset')
  const element = document.createElement('div')
  element.className = 'loudness'
  element.setAttribute('role', 'group')
  element.setAttribute('aria-label', 'Loudness of the master')
  const list = document.createElement('dl')
  const values = new Map(ROWS.map(({ key, term, title }) => {
    const name = document.createElement('dt')
    name.textContent = term
    const value = document.createElement('dd')
    value.textContent = 'none yet'
    for (const part of [name, value]) part.title = title
    list.append(name, value)
    return [key, value]
  }))
  const reset = document.createElement('button')
  reset.type = 'button'
  reset.className = 'loudness-reset'
  reset.textContent = 'Reset'
  reset.title = 'Measure integrated loudness and true peak from here'
  reset.setAttribute('aria-label', 'Reset the loudness of the master')
  // Drawn only once there is something to clear.
  reset.hidden = true
  reset.addEventListener('click', () => onReset())
  element.append(list, reset)

  return {
    element,
    /** `figures` holds a number or null under each row's key. */
    set (figures) {
      for (const { key, text } of ROWS) {
        const value = figures[key]
        const said = value === null ? 'none yet' : text(value)
        const cell = values.get(key)
        if (cell.textContent !== said) cell.textContent = said
      }
      const measured = figures.integratedLufs !== null || figures.truePeakDbTP !== null
      // Not taken away from under a finger or the keyboard: pressing it is what empties the figures for a moment.
      if (measured) reset.hidden = false
    }
  }
}

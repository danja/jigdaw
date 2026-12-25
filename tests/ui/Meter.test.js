// tests/ui/Meter.test.js
import { describe, it, expect, beforeEach } from 'vitest'
import { parseHTML } from 'linkedom'
import { createMeter } from '../../src/ui/Meter.js'

let document, window
beforeEach(() => { ({ document, window } = parseHTML('<!doctype html><body></body>')) })
const both = peak => ({ left: peak, right: peak })
const classes = (meter, side = 'left') => [...meter.element.querySelectorAll(`.meter[data-side=${side}] i`)].map(i => i.className)

describe('the meter', () => {
  it('is named for what it measures, and hides the bars from assistive technology', () => {
    const meter = createMeter(document, { label: 'Sprout' })
    expect(meter.element.getAttribute('aria-label')).toBe('Level of Sprout')
    expect(meter.element.querySelector('.meter-pair').getAttribute('aria-hidden')).toBe('true')
    expect(meter.element.querySelector('.meter-readout').textContent).toBe('-inf dB')
    expect(meter.element.querySelector('[aria-live]')).toBeNull()
  })

  it('refuses to be built without saying what it measures', () => {
    expect(() => createMeter(document, {})).toThrow(/label/)
  })

  it('lights bars for the level, the top two as hot, and shows the held peak as text', () => {
    const meter = createMeter(document, { label: 'Master', bars: 12 })
    meter.set(both(1), 0)
    expect(classes(meter)).toEqual([...Array(10).fill('on'), 'hot', 'hot'])
    expect(meter.element.querySelector('.meter-readout').textContent).toBe('0.0 dB')
    meter.set(both(0), 100)
    expect(classes(meter).every(c => c === '')).toBe(true)
    // The number is still the peak a moment ago.
    expect(meter.element.querySelector('.meter-readout').textContent).toBe('0.0 dB')
    meter.set(both(0), 5000)
    expect(meter.element.querySelector('.meter-readout').textContent).toBe('-inf dB')
  })

  it('shows each side by itself, and the louder one as the number', () => {
    const meter = createMeter(document, { label: 'Master', bars: 12 })
    meter.set({ left: 0, right: 1 }, 0)
    expect(classes(meter, 'left').every(c => c === '')).toBe(true)
    expect(classes(meter, 'right').every(c => c !== '')).toBe(true)
    expect(meter.element.querySelector('.meter-readout').textContent).toBe('0.0 dB')
    expect(meter.element.querySelector('.meter-clip').hidden).toBe(false)
  })

  it('touches the page only when what it shows has changed', () => {
    const meter = createMeter(document, { label: 'Master' })
    const cell = meter.element.querySelector('.meter i')
    meter.set(both(0.5), 0)
    // Marked by hand: a second frame at the same level must leave it alone, as a redraw would not.
    cell.className = 'marked'
    meter.set(both(0.5), 16)
    meter.set(both(0.5), 32)
    expect(cell.className).toBe('marked')
    meter.set(both(0), 48)
    expect(cell.className).toBe('')
  })
})

describe('the clip hold on a meter', () => {
  const button = meter => meter.element.querySelector('.meter-clip')

  it('draws no button until the level has clipped, then holds it until pressed', () => {
    const meter = createMeter(document, { label: 'Pad' })
    expect(button(meter).hidden).toBe(true)
    meter.set(both(0.5), 0)
    expect(button(meter).hidden).toBe(true)
    meter.set(both(1), 16)
    meter.set(both(0.1), 32)
    expect(button(meter).hidden).toBe(false)
    expect(button(meter).getAttribute('aria-label')).toBe('Pad clipped. Press to clear')
    button(meter).dispatchEvent(new window.Event('click'))
    expect(button(meter).hidden).toBe(true)
    meter.set(both(0.1), 48)
    expect(button(meter).hidden).toBe(true)
  })
})

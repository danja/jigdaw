// tests/ui/LoudnessReadout.test.js
import { describe, it, expect, beforeEach } from 'vitest'
import { parseHTML } from 'linkedom'
import { createLoudnessReadout } from '../../src/ui/LoudnessReadout.js'

let document, window, resets, readout
beforeEach(() => {
  ({ document, window } = parseHTML('<!doctype html><body></body>'))
  resets = 0
  readout = createLoudnessReadout(document, { onReset: () => resets++ })
})
const none = { shortTermLufs: null, integratedLufs: null, truePeakDbTP: null, correlation: null }
const rows = () => Object.fromEntries([...readout.element.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent]))
const button = () => readout.element.querySelector('button')

describe('the loudness readout', () => {
  it('names itself and each figure, and is not announced as it changes', () => {
    expect(readout.element.getAttribute('aria-label')).toBe('Loudness of the master')
    expect(rows()).toEqual({ 'Short-term': 'none yet', Integrated: 'none yet', 'True peak': 'none yet', Correlation: 'none yet' })
    expect(readout.element.querySelector('[aria-live],[role=status]')).toBeNull()
  })

  it('shows the figures with their units, and says in words when the sides cancel', () => {
    readout.set({ shortTermLufs: -14.23, integratedLufs: -16, truePeakDbTP: 0.44, correlation: -0.4 })
    expect(rows()).toEqual({ 'Short-term': '-14.2 LUFS', Integrated: '-16.0 LUFS', 'True peak': '+0.4 dBTP', Correlation: '-0.40 cancels in mono' })
    readout.set({ ...none, correlation: 1 })
    expect(rows()).toMatchObject({ Correlation: '+1.00', Integrated: 'none yet' })
  })

  it('offers Reset only once there is something to clear, and then leaves it in place', () => {
    readout.set(none)
    expect(button().hidden).toBe(true)
    readout.set({ ...none, truePeakDbTP: -20 })
    expect(button().hidden).toBe(false)
    button().dispatchEvent(new window.Event('click'))
    expect(resets).toBe(1)
    readout.set(none)
    expect(button().hidden, 'not taken from under the focus').toBe(false)
  })
})

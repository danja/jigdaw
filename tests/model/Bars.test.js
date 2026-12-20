// tests/model/Bars.test.js
import { describe, it, expect } from 'vitest'
import { createBars } from '../../src/model/Bars.js'

// 4/4 for two bars, then 3/4 from beat 8 for two bars, then 6/8 from beat 14.
const changing = () => createBars({
  beatsPerBar: 4,
  beatUnit: 4,
  signaturePoints: [{ atBeat: 14, beatsPerBar: 6, beatUnit: 8 }, { atBeat: 8, beatsPerBar: 3, beatUnit: 4 }]
})

describe('bars', () => {
  it('counts every bar as beatsPerBar long without changes, and says it is uniform', () => {
    const bars = createBars({ beatsPerBar: 4, beatUnit: 4, signaturePoints: [] })
    expect(bars.uniform).toBe(true)
    expect(bars.at(9.5)).toEqual({ bar: 2, beatInBar: 1.5, beatsPerBar: 4, beatUnit: 4, start: 8 })
    expect(bars.startOf(3)).toBe(12)
  })

  it('numbers bars on through each change, in that bar\'s own signature', () => {
    const bars = changing()
    expect(bars.uniform).toBe(false)
    expect(bars.at(7)).toMatchObject({ bar: 1, beatInBar: 3, beatsPerBar: 4 })
    expect(bars.at(8)).toMatchObject({ bar: 2, beatInBar: 0, beatsPerBar: 3, beatUnit: 4 })
    expect(bars.at(12)).toMatchObject({ bar: 3, beatInBar: 1, start: 11 })
    expect(bars.at(14)).toMatchObject({ bar: 4, beatInBar: 0, beatsPerBar: 6, beatUnit: 8 })
    expect(bars.at(21)).toMatchObject({ bar: 5, beatInBar: 1, start: 20 })
    expect([0, 1, 2, 3, 4, 5].map(b => bars.startOf(b))).toEqual([0, 4, 8, 11, 14, 20])
  })

  it('lists the bars that start before a beat, with each one\'s signature', () => {
    expect(changing().until(15).map(b => [b.bar, b.start, b.beatsPerBar])).toEqual([[0, 0, 4], [1, 4, 4], [2, 8, 3], [3, 11, 3], [4, 14, 6]])
    expect(changing().until(0)).toEqual([])
  })

  it('runs the first signature back before beat zero, as a count-in does', () => {
    expect(changing().at(-1)).toMatchObject({ bar: -1, beatInBar: 3 })
  })

  it('names a position by bar and beat through the change, as every label does', async () => {
    const { barBeat } = await import('../../src/ui/ClipText.js')
    expect(barBeat(12, changing())).toBe('bar 4 beat 2')
    expect(barBeat(12, 4)).toBe('bar 4 beat 1')
    expect(barBeat(14.5, changing())).toBe('bar 5 beat 1.5')
  })

  it('refuses a change off a bar line, and a signature that is not one', () => {
    expect(() => createBars({ beatsPerBar: 4, beatUnit: 4, signaturePoints: [{ atBeat: 6, beatsPerBar: 3, beatUnit: 4 }] })).toThrow(/bar line/)
    expect(() => createBars({ beatsPerBar: 0, beatUnit: 4, signaturePoints: [] })).toThrow(/at least one beat/)
    expect(() => createBars({ beatsPerBar: 4, beatUnit: 4 })).toThrow(/array/)
  })
})

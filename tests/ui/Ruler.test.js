// tests/ui/Ruler.test.js
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createRuler } from '../../src/ui/Ruler.js'
import { createBars, uniformBars } from '../../src/model/Bars.js'

const setup = (ppb, onSeek = null) => {
  const { document, window } = parseHTML('<html><body></body></html>')
  const ruler = createRuler(document, { ppb: () => ppb, onSeek, snapBeat: beat => Math.round(beat) })
  const click = clientX => {
    const e = new window.Event('click', { bubbles: true })
    Object.defineProperty(e, 'clientX', { value: clientX })
    ruler.element.dispatchEvent(e)
  }
  return { ruler, click }
}

describe('Ruler', () => {
  it('is for the eye only and numbers bars from one, with beat ticks once a beat is wide enough', () => {
    const { ruler } = setup(24)
    ruler.draw({ bars: uniformBars(4).until(12), width: 288 })
    expect(ruler.element.getAttribute('aria-hidden')).toBe('true')
    expect([...ruler.element.querySelectorAll('span')].map(s => s.textContent)).toEqual(['1', '2', '3'])
    expect(ruler.element.querySelectorAll('i')).toHaveLength(9)
    expect(ruler.element.style.width).toBe('288px')
  })

  it('labels every few bars when zoomed out, and draws no ticks below 12 pixels a beat', () => {
    const { ruler } = setup(4)
    ruler.draw({ bars: uniformBars(4).until(32), width: 128 })
    expect([...ruler.element.querySelectorAll('span')].map(s => s.textContent)).toEqual(['1', '4', '7'])
    expect(ruler.element.querySelectorAll('i')).toHaveLength(0)
  })

  it('rewrites itself in place rather than adding to what it drew', () => {
    const { ruler } = setup(24)
    ruler.draw({ bars: uniformBars(4).until(12), width: 288 })
    ruler.draw({ bars: uniformBars(4).until(8), width: 192 })
    expect(ruler.element.querySelectorAll('span')).toHaveLength(2)
  })

  it('draws bars of different lengths where they fall, with ticks only inside each', () => {
    const { ruler } = setup(24)
    // 4/4, then 3/4 from beat 4: bar 2 at beat 4 and bar 3 at beat 7.
    const bars = createBars({ beatsPerBar: 4, beatUnit: 4, signaturePoints: [{ atBeat: 4, beatsPerBar: 3, beatUnit: 4 }] })
    ruler.draw({ bars: bars.until(10), width: 240 })
    expect([...ruler.element.querySelectorAll('span')].map(s => [s.textContent, s.style.left])).toEqual([['1', '0px'], ['2', '96px'], ['3', '168px']])
    expect([...ruler.element.querySelectorAll('i')].map(i => parseFloat(i.style.left) / 24)).toEqual([1, 2, 3, 5, 6, 8, 9])
  })

  it('seeks to the snapped beat under a click, and does nothing without a seek', () => {
    const seen = []
    setup(24, beat => seen.push(beat)).click(60)
    expect(seen).toEqual([3])
    expect(() => setup(24).click(60)).not.toThrow()
  })
})

// tests/ui/GoTo.test.js
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { parsePosition, openGoTo } from '../../src/ui/GoTo.js'

// 120 bpm throughout: two beats a second.
const AT_120 = { beatsPerBar: 4, beatAtSeconds: s => s * 2 }

describe('reading a position', () => {
  it('reads a bar, a bar and beat, and hundredths of a beat, counted from 1 as the readout counts', () => {
    expect(parsePosition('1', AT_120)).toEqual({ ok: true, beat: 0 })
    expect(parsePosition('5', AT_120)).toEqual({ ok: true, beat: 16 })
    expect(parsePosition('5.3', AT_120)).toEqual({ ok: true, beat: 18 })
    expect(parsePosition(' 5 . 3 ', AT_120)).toEqual({ ok: true, beat: 18 })
    expect(parsePosition('5.3.50', AT_120)).toEqual({ ok: true, beat: 18.5 })
    expect(parsePosition('5.3.5', AT_120)).toEqual({ ok: true, beat: 18.5 })
  })

  it('reads minutes and seconds through the tempo map, not by assuming a tempo', () => {
    expect(parsePosition('0:10', AT_120)).toEqual({ ok: true, beat: 20 })
    expect(parsePosition('1:20.5', AT_120)).toEqual({ ok: true, beat: 161 })
    const slower = { beatsPerBar: 4, beatAtSeconds: s => s }
    expect(parsePosition('0:10', slower)).toEqual({ ok: true, beat: 10 })
  })

  it('counts beats against the bar it is given', () => {
    const waltz = { beatsPerBar: 3, beatAtSeconds: s => s }
    expect(parsePosition('2.3', waltz)).toEqual({ ok: true, beat: 5 })
    expect(parsePosition('2.4', waltz).message).toMatch(/beats 1 to 3/)
  })

  it('refuses what is not a position, saying what one looks like', () => {
    for (const text of ['', '  ', 'soon', '0', '5.0', '-2', '1:75', '5.3.1.1', '1:2:3']) {
      const result = parsePosition(text, AT_120)
      expect(result.ok, text).toBe(false)
      expect(result.message, text).toMatch(/like 5\.3.*like 1:20\.5/)
    }
    expect(parsePosition('0', AT_120).message).toMatch(/counted from 1/)
    expect(parsePosition('1:75', AT_120).message).toMatch(/under a minute/)
  })

  it('needs a whole number of beats to a bar and the tempo map', () => {
    expect(() => parsePosition('1', { beatsPerBar: 0, beatAtSeconds: s => s })).toThrow(/whole number/)
    expect(() => parsePosition('1', { beatsPerBar: 4 })).toThrow(/beatAtSeconds/)
  })
})

describe('the field', () => {
  const start = () => {
    const { document, window } = parseHTML('<!doctype html><html><body><div id="time"><button id="position">3 . 2</button></div></body></html>')
    const target = document.getElementById('position')
    const seen = { went: [], errors: [] }
    const focused = []
    target.focus = () => focused.push('position')
    const field = openGoTo(document, { target, reading: () => AT_120, onGo: b => seen.went.push(b), onError: m => seen.errors.push(m) })
    const key = k => field.dispatchEvent(Object.assign(new window.Event('keydown', { cancelable: true, bubbles: true }), { key: k }))
    return { document, target, field, seen, focused, key }
  }

  it('opens over the readout holding where the playhead is, and Enter goes there and gives the focus back', () => {
    const { document, target, field, seen, focused, key } = start()
    expect(target.hidden).toBe(true)
    expect(field.value).toBe('3.2')
    expect(field.getAttribute('aria-label')).toBe('Go to a position')
    field.value = '9.1'
    key('Enter')
    expect(seen.went).toEqual([32])
    expect(document.querySelector('.goto-field')).toBe(null)
    expect(target.hidden).toBe(false)
    expect(focused).toEqual(['position'])
  })

  it('stays open on a position it cannot read, marked invalid and described by the reason', () => {
    const { document, field, seen, key } = start()
    field.value = 'soon'
    key('Enter')
    expect(seen.went).toEqual([])
    expect(seen.errors).toHaveLength(1)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(field.getAttribute('aria-describedby')).textContent).toBe(seen.errors[0])
    field.value = '2'
    key('Enter')
    expect(seen.went).toEqual([4])
  })

  it('goes nowhere on Escape', () => {
    const { document, seen, focused, key } = start()
    key('Escape')
    expect(seen.went).toEqual([])
    expect(document.querySelector('.goto-field')).toBe(null)
    expect(focused).toEqual(['position'])
  })

  it("keeps what is typed from reaching the page's shortcuts", () => {
    const { document, field, key } = start()
    let reached = 0
    document.body.addEventListener('keydown', () => { reached += 1 })
    key('d')
    key('Enter')
    expect(reached).toBe(0)
    expect(field).toBeTruthy()
  })
})

// tests/ui/RazorArea.test.js
//
// What the keys and the menu do with an area. Drawing one with the pointer needs a page with a size, and is checked by bin/check-razor.js.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createRazorArea } from '../../src/ui/RazorArea.js'
import { TimeView } from '../../src/ui/TimeView.js'
import { uniformBars } from '../../src/model/Bars.js'

function setup ({ canPaste = false, moves = true, automation = null } = {}) {
  const { document, window } = parseHTML('<!doctype html><body><div id="box"></div></body>')
  window.HTMLElement.prototype.focus = function () { document.activeElement = this }
  const container = document.getElementById('box')
  const lanes = ['a', 'b', 'c'].map(id => {
    const lane = document.createElement('div')
    const name = Object.assign(document.createElement('button'), { id: `show-track-${id}` })
    container.append(name, lane)
    return { id, lane }
  })
  const calls = []
  const said = []
  const opened = []
  const actions = Object.fromEntries(['onCopy', 'onCut', 'onPaste', 'onDelete', 'onClose', 'onSplit', 'onExport'].map(name => [name, area => calls.push([name, area])]))
  const razor = createRazorArea(document, {
    container, view: new TimeView(), bars: () => uniformBars(4), step: () => 1, snapBeat: b => b, rows: () => lanes, labelOf: id => `Track ${id}`,
    menu: { open: items => opened.push(items) }, say: text => said.push(text), actions: { ...actions, canPaste: () => canPaste, automation: () => automation, onAutomation: on => calls.push(['onAutomation', on]), onMove: (area, { startBeat, trackTo, copy }) => { calls.push(['onMove', area, startBeat, area.trackIds.map(trackTo).join(''), copy]); return moves } }
  })
  razor.set({ fromBeat: 4, toBeat: 8, trackIds: ['a', 'b'] }, { focus: true })
  const main = () => document.getElementById('razor-area')
  const press = (key, more = {}) => main().dispatchEvent(Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key, ...more }))
  return { razor, main, press, calls, said, opened, lanes, document }
}

describe('the razor area', () => {
  it('is one button, on the first track, that says what it covers, and is only drawn on the others', () => {
    const { main, lanes } = setup()
    expect(main().getAttribute('aria-label')).toBe('Razor area, bar 2 beat 1 to bar 3 beat 1, on Track a, Track b')
    expect(lanes.map(l => [...l.lane.children].map(e => [e.tagName, e.getAttribute('aria-hidden')]))).toEqual([[['BUTTON', null]], [['DIV', 'true']], []])
  })

  it('moves and stretches with the arrows, stops at the ends, and says where it is', () => {
    const { razor, press, said } = setup()
    const now = () => [razor.area.fromBeat, razor.area.toBeat, razor.area.trackIds.join('')]
    press('ArrowRight'); expect(now()).toEqual([5, 9, 'ab'])
    press('ArrowLeft', { shiftKey: true }); expect(now()).toEqual([5, 8, 'ab'])
    press('ArrowDown'); expect(now()).toEqual([5, 8, 'bc'])
    press('ArrowDown'); expect(now()).toEqual([5, 8, 'bc'])
    press('ArrowUp', { shiftKey: true }); press('ArrowUp', { shiftKey: true }); expect(now()).toEqual([5, 8, 'b'])
    press('ArrowDown', { shiftKey: true }); expect(now()).toEqual([5, 8, 'bc'])
    for (let i = 0; i < 9; i++) press('ArrowLeft')
    expect(now()).toEqual([0, 3, 'bc'])
    for (let i = 0; i < 9; i++) press('ArrowLeft', { shiftKey: true })
    expect(now()).toEqual([0, 1, 'bc'])
    expect(said.at(-1)).toBe('Razor area, bar 1 beat 1 to bar 1 beat 2, on Track b, Track c')
  })

  it('takes what is in it along with Alt, as far as there is room, and stays when that is refused', () => {
    const { razor, press, calls, said } = setup()
    const area = razor.area
    press('ArrowRight', { altKey: true })
    expect(calls.at(-1)).toEqual(['onMove', area, 5, 'ab', false])
    press('ArrowDown', { altKey: true })
    expect(calls.at(-1).slice(2)).toEqual([5, 'bc', false])
    expect(said.at(-1)).toMatch(/^Moved\. Razor area, .* on Track b, Track c$/)
    press('ArrowDown', { altKey: true })
    expect(calls).toHaveLength(2)
    const locked = setup({ moves: false })
    locked.press('ArrowLeft', { altKey: true })
    expect(locked.razor.area).toMatchObject({ fromBeat: 4, toBeat: 8 })
  })

  it('keeps the focus when it moves to another track, and gives it to the track when it is let go', () => {
    const { razor, main, press, document } = setup()
    press('ArrowDown')
    expect(document.activeElement).toBe(main())
    press('Escape')
    expect([razor.area, main(), document.activeElement.id]).toEqual([null, null, 'show-track-b'])
  })

  it('hands the area to what is asked for, and offers a paste only when there is something to paste', () => {
    const { press, calls, main, opened, razor } = setup()
    press('c', { ctrlKey: true }); press('x', { metaKey: true }); press('v', { ctrlKey: true }); press('s'); press('Delete'); press('Delete', { ctrlKey: true, shiftKey: true })
    expect(calls.map(c => c[0])).toEqual(['onCopy', 'onCut', 'onPaste', 'onSplit', 'onDelete', 'onClose'])
    expect(calls.every(c => c[1] === razor.area)).toBe(true)
    main().click()
    const labels = opened[0].filter(i => i !== '-').map(i => i.label)
    expect(labels).toEqual(['Copy', 'Cut', 'Delete', 'Delete and close the gap', 'Split at both edges', 'Export', 'Clear the area'])
    const more = setup({ canPaste: true })
    more.main().click()
    expect(more.opened[0].map(i => i.label)).toContain('Paste at the playhead')
  })

  it('offers to take automation along only where there is some, and says whether it does', () => {
    const { main, opened, calls } = setup({ automation: false })
    main().click()
    const item = opened[0].find(i => i.label === 'Take automation along')
    expect(item.checked).toBe(false)
    item.run()
    expect(calls).toEqual([['onAutomation', true]])
  })

  it('loses a track that has gone, and goes with the last', () => {
    const { razor } = setup()
    razor.prune(id => id !== 'a')
    expect(razor.area.trackIds).toEqual(['b'])
    razor.prune(() => false)
    expect(razor.area).toBe(null)
  })
})

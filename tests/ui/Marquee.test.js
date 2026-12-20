// tests/ui/Marquee.test.js
//
// There is no layout here, so each clip is given the place a browser would measure. The move and the release arrive on
// the document, as a real drag's do once the pointer leaves the space.
import { describe, it, expect, beforeEach } from 'vitest'
import { parseHTML } from 'linkedom'
import { attachMarquee } from '../../src/ui/Marquee.js'
import { Selection } from '../../src/model/Selection.js'

let document
let window
beforeEach(() => { ({ document, window } = parseHTML('<!doctype html><body></body>')) })

const event = (type, props = {}) => {
  const e = new window.Event(type, { bubbles: true, cancelable: true })
  for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v })
  return e
}

function rig ({ selected = [] } = {}) {
  const container = document.createElement('div')
  container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 1000 })
  const place = (id, left, top) => {
    const b = document.createElement('button')
    b.id = `clip-${id}`
    b.className = 'clip'
    b.getBoundingClientRect = () => ({ left, top, right: left + 100, bottom: top + 40 })
    container.append(b)
  }
  // a and b on the first track, c on the second, d far to the right.
  place('a', 0, 0); place('b', 200, 0); place('c', 50, 60); place('d', 800, 60)
  const space = document.createElement('div')
  container.append(space)
  document.body.append(container)
  const selection = new Selection()
  if (selected.length) selection.set('clip', selected)
  const said = []
  attachMarquee(space, { document, container, selection, clips: () => [...container.querySelectorAll('.clip')], say: t => said.push(t) })
  const drag = (from, to, init = {}) => {
    space.dispatchEvent(event('pointerdown', { button: 0, clientX: from[0], clientY: from[1], ...init }))
    document.dispatchEvent(event('pointermove', { clientX: to[0], clientY: to[1] }))
    document.dispatchEvent(event('pointerup', { clientX: to[0], clientY: to[1] }))
  }
  return { space, container, selection, said, drag }
}

describe('a box drawn from the empty space', () => {
  it('chooses the clips it touches, from below and to the left, and says how many', () => {
    const r = rig({ selected: ['d'] })
    // From the space under the tracks, up and right across a, b and c's corners.
    r.drag([20, 200], [210, 30])
    expect(r.selection.kind).toBe('clip')
    expect(r.selection.ids.sort()).toEqual(['a', 'b', 'c'])
    expect(r.said).toEqual(['3 clips in the box, 3 chosen'])
    expect(r.container.querySelector('.marquee')).toBeNull()
  })

  it('adds to the choice with Shift held', () => {
    const r = rig({ selected: ['d'] })
    r.drag([20, 200], [60, 70], { shiftKey: true })
    expect(r.selection.ids.sort()).toEqual(['c', 'd'])
  })

  it('does nothing on a click, or a press that starts on something else', () => {
    const r = rig({ selected: ['d'] })
    r.drag([20, 200], [21, 201])
    const other = r.container.querySelector('#clip-a')
    other.dispatchEvent(event('pointerdown', { button: 0, clientX: 0, clientY: 0 }))
    document.dispatchEvent(event('pointermove', { clientX: 300, clientY: 300 }))
    expect(r.selection.ids).toEqual(['d'])
    expect(r.said).toEqual([])
  })

  it('puts the choice back on Escape, and stops listening', () => {
    const r = rig({ selected: ['d'] })
    r.space.dispatchEvent(event('pointerdown', { button: 0, clientX: 20, clientY: 200 }))
    document.dispatchEvent(event('pointermove', { clientX: 210, clientY: 30 }))
    expect(r.selection.ids.length).toBe(3)
    expect(r.container.querySelector('.marquee')).not.toBeNull()
    document.dispatchEvent(event('keydown', { key: 'Escape' }))
    expect(r.selection.ids).toEqual(['d'])
    expect(r.container.querySelector('.marquee')).toBeNull()
    document.dispatchEvent(event('pointermove', { clientX: 900, clientY: 90 }))
    expect(r.selection.ids).toEqual(['d'])
  })
})

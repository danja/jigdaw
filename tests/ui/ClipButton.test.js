// tests/ui/ClipButton.test.js
//
// ClipButton.js and ClipText.js were split out of Timeline.js. The behaviour is held by tests/ui/Timeline.test.js, which
// goes through the timeline; these check what the split itself promised: each module stands on its own, and
// Timeline.js is still the front door for what callers import from it.
import { describe, it, expect, beforeEach } from 'vitest'
import { parseHTML } from 'linkedom'
import { createClipButton } from '../../src/ui/ClipButton.js'
import { barBeat, describeClip } from '../../src/ui/ClipText.js'
import * as timeline from '../../src/ui/Timeline.js'
import { TimeView } from '../../src/ui/TimeView.js'
import { Selection } from '../../src/model/Selection.js'
import { createContextMenu } from '../../src/ui/ContextMenu.js'

let document
let window
beforeEach(() => { ({ document, window } = parseHTML('<!doctype html><body></body>')) })

describe('the split of Timeline.js', () => {
  it('still re-exports the clip text from Timeline.js, as the same functions', () => {
    expect(timeline.barBeat).toBe(barBeat)
    expect(timeline.describeClip).toBe(describeClip)
  })

  it('says in words that a MIDI clip loops, and how often, and says nothing of it otherwise', () => {
    const clip = { kind: 'midi', startBeat: 0, lengthBeats: 8, notes: [] }
    expect(describeClip({ ...clip, loopBeats: 2 }, { bars: 4 })).toContain('0 notes, looping every 2 beats,')
    expect(describeClip({ ...clip, loopBeats: 1 }, { bars: 4 })).toContain('looping every 1 beat,')
    expect(describeClip(clip, { bars: 4 })).not.toContain('looping')
  })

  it('builds a clip button on its own, to scale, named and selectable', () => {
    const calls = []
    const record = name => (...args) => calls.push([name, ...args])
    const view = new TimeView()
    const selection = new Selection()
    const handlers = Object.fromEntries(['onMove', 'onResize', 'onOpen', 'onRemove', 'onSplit', 'onDuplicate', 'onMute', 'onCopy', 'onCut', 'onPaste', 'onLock', 'onTrim'].map(n => [n, record(n)]))
    const make = createClipButton(document, { ppb: () => view.pixelsPerBeat, view, selection, ...handlers })
    const clip = { id: 'c1', kind: 'midi', startBeat: 4, lengthBeats: 8, notes: [{}, {}] }
    const button = make(clip, { beatsPerBar: 4, playsIntoNothing: false, peaks: null })
    document.body.append(button)
    expect(button.id).toBe('clip-c1')
    expect(button.style.left).toBe(`${4 * view.pixelsPerBeat}px`)
    expect(button.getAttribute('aria-label')).toBe(describeClip(clip, { bars: 4 }))
    button.click()
    expect(calls).toEqual([['onOpen', 'c1']])
    expect(selection.has('clip', 'c1')).toBe(true)
  })

  it('refuses nothing silently: a clip button needs the handlers it calls', () => {
    const make = createClipButton(document, { ppb: () => 10, view: new TimeView(), selection: new Selection() })
    const button = make({ id: 'c', kind: 'midi', startBeat: 0, lengthBeats: 1, notes: [] }, { beatsPerBar: 4 })
    document.body.append(button)
    expect(() => button.click()).toThrow()
  })
})

describe('Space on a clip', () => {
  function build () {
    const calls = []
    const view = new TimeView()
    const selection = new Selection()
    const handlers = Object.fromEntries(['onMove', 'onResize', 'onOpen', 'onRemove', 'onSplit', 'onDuplicate', 'onMute', 'onCopy', 'onCut', 'onPaste', 'onLock', 'onTrim'].map(n => [n, (...a) => calls.push([n, ...a])]))
    const make = createClipButton(document, { ppb: () => view.pixelsPerBeat, view, selection, ...handlers })
    const button = make({ id: 'c1', kind: 'midi', startBeat: 0, lengthBeats: 4, notes: [] }, { beatsPerBar: 4, playsIntoNothing: false, peaks: null })
    document.body.append(button)
    return { button, calls, selection }
  }
  // Ctrl+Space: Space alone is the transport (docs/key-bindings.md).
  const space = (button, init = { ctrlKey: true }) => {
    const e = Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key: ' ', ...init })
    button.dispatchEvent(e)
    return e
  }

  it('adds the clip to the selection and takes it out again, and opens nothing', () => {
    const { button, calls, selection } = build()
    const first = space(button)
    expect(selection.has('clip', 'c1')).toBe(true)
    space(button)
    expect(selection.has('clip', 'c1')).toBe(false)
    expect(calls).toEqual([])
    // Prevented, so the browser's own press of the button (select and open) does not follow.
    expect(first.defaultPrevented).toBe(true)
  })

  it('keeps the other clips in the selection', () => {
    const { button, selection } = build()
    selection.set('clip', ['other'])
    space(button)
    expect(selection.ids.sort()).toEqual(['c1', 'other'])
  })

  it('is left to the page as Space alone, which is the transport, and with Alt', () => {
    const { button, selection } = build()
    space(button, {})
    space(button, { altKey: true })
    space(button, { ctrlKey: true, altKey: true })
    expect(selection.has('clip', 'c1')).toBe(false)
  })
})

describe('a clip\'s name', () => {
  const make = ({ onRename = null, withMenu = false } = {}) => {
    window.HTMLInputElement.prototype.select = function () {}
    const view = new TimeView()
    const noop = () => {}
    const handlers = Object.fromEntries(['onMove', 'onResize', 'onOpen', 'onRemove', 'onSplit', 'onDuplicate', 'onMute', 'onCopy', 'onCut', 'onPaste', 'onLock', 'onTrim'].map(n => [n, noop]))
    const menu = withMenu ? createContextMenu(document) : null
    const build = createClipButton(document, { ppb: () => view.pixelsPerBeat, view, selection: new Selection(), ...handlers, onRename, menu })
    const lane = document.createElement('div')
    document.body.append(lane)
    const put = clip => { const b = build(clip, { beatsPerBar: 4, playsIntoNothing: false, peaks: null }); lane.append(b); return b }
    const key = (target, key) => target.dispatchEvent(Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key }))
    return { put, key, menu }
  }
  const clip = { id: 'c1', kind: 'midi', startBeat: 0, lengthBeats: 4, notes: [{}, {}] }

  it('is shown before what the clip holds, and said first', () => {
    const { put } = make()
    const button = put({ ...clip, label: 'Riser' })
    expect(button.textContent.startsWith('Riser 2♪')).toBe(true)
    expect(button.getAttribute('aria-label')).toMatch(/^Riser, MIDI clip, 2 notes/)
    expect(put({ ...clip, id: 'c2' }).getAttribute('aria-label')).toMatch(/^MIDI clip/)
  })

  it('is changed in place by F2: Enter keeps it, an empty field takes it away, Escape changes nothing', () => {
    const named = []
    const { put, key } = make({ onRename: (id, label) => named.push([id, label]) })
    const button = put({ ...clip, label: 'Riser' })
    key(button, 'F2')
    let field = document.querySelector('.rename-field')
    expect(field.value).toBe('Riser')
    field.value = 'Drop'
    key(field, 'Enter')
    key(button, 'F2')
    field = document.querySelector('.rename-field')
    field.value = ''
    key(field, 'Enter')
    key(button, 'F2')
    field = document.querySelector('.rename-field')
    field.value = 'Not this'
    key(field, 'Escape')
    expect(named).toEqual([['c1', 'Drop'], ['c1', null]])
    expect(document.querySelector('.rename-field')).toBe(null)
  })

  it('keeps the keys typed into a name from the page\'s own shortcuts further up', () => {
    const { put, key } = make({ onRename () {} })
    const button = put(clip)
    const heard = []
    document.addEventListener('keydown', e => heard.push(e.key))
    key(button, 'F2')
    heard.length = 0
    for (const k of ['d', ' ', 'Delete']) key(document.querySelector('.rename-field'), k)
    expect(heard).toEqual([])
  })

  it('is offered in the menu as Rename, and not at all without a way to rename', () => {
    const { put, menu } = make({ onRename () {}, withMenu: true })
    put(clip).dispatchEvent(Object.assign(new window.Event('contextmenu', { bubbles: true, cancelable: true }), { button: 2, clientX: 5, clientY: 5 }))
    expect([...menu.element.querySelectorAll('button')].map(b => b.textContent)).toContain('RenameF2')
    const plain = make({ withMenu: true })
    const b = plain.put({ ...clip, id: 'c3' })
    plain.key(b, 'F2')
    expect(document.querySelector('.rename-field')).toBe(null)
    b.dispatchEvent(Object.assign(new window.Event('contextmenu', { bubbles: true, cancelable: true }), { button: 2, clientX: 5, clientY: 5 }))
    expect([...plain.menu.element.querySelectorAll('button')].map(x => x.textContent).some(t => t.startsWith('Rename'))).toBe(false)
  })
})

// tests/ui/MarkerRow.test.js
//
// The row of markers and regions on its own. Each is a button that names itself with where it is; Enter or a click goes
// there, F2 or a double click renames it in place, Delete removes it, and the menu offers the same.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createMarkerRow, LANE_PX } from '../../src/ui/MarkerRow.js'
import { TimeView } from '../../src/ui/TimeView.js'
import { createContextMenu } from '../../src/ui/ContextMenu.js'

const build = ({ withMenu = false } = {}) => {
  const { document, window } = parseHTML('<html><body></body></html>')
  // linkedom has no select(), which a browser's text field has; the rename selects the old name so typing replaces it.
  window.HTMLInputElement.prototype.select = function () {}
  const menu = withMenu ? createContextMenu(document) : null
  const view = new TimeView()
  const calls = []
  const row = createMarkerRow(document, {
    view,
    bpb: () => 4,
    onSeek: beat => calls.push(['seek', beat]),
    onRename: (kind, id, label) => calls.push(['rename', kind, id, label]),
    onRemove: (kind, id) => calls.push(['remove', kind, id]),
    menu
  })
  document.body.append(row.element)
  const key = (target, key) => target.dispatchEvent(Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key }))
  const $ = id => document.getElementById(id)
  return { document, window, view, row, calls, key, $, menu }
}

const MARKERS = [{ id: 'm2', atBeat: 16, label: null }, { id: 'm1', atBeat: 0, label: 'Intro' }]
const REGIONS = [{ id: 'r1', startBeat: 16, lengthBeats: 32, label: 'Groove' }]

describe('the row of markers and regions', () => {
  it('is left out, with no height, while there are none', () => {
    const { row } = build()
    row.draw({ markers: [], regions: [], width: 800 })
    expect(row.element.hidden).toBe(true)
    expect(row.height()).toBe(0)
  })

  it('gives each kind a lane of its own, left out while it is empty', () => {
    const { row } = build()
    row.draw({ markers: MARKERS, regions: [], width: 800 })
    expect(row.element.hidden).toBe(false)
    expect(row.element.querySelector('.region-lane').hidden).toBe(true)
    expect(row.height()).toBe(LANE_PX)
    row.draw({ markers: MARKERS, regions: REGIONS, width: 800 })
    expect(row.height()).toBe(2 * LANE_PX)
    expect(row.element.querySelector('.marker-lane').children.length).toBe(2)
    expect(row.element.querySelector('.region-lane').children.length).toBe(1)
  })

  it('names each one with where it is, and one with no name by its place along the timeline', () => {
    const { row, $, view } = build()
    row.draw({ markers: MARKERS, regions: REGIONS, width: 800 })
    expect($('marker-m1').getAttribute('aria-label')).toBe('Marker Intro, bar 1 beat 1')
    expect($('marker-m2').textContent).toBe('Marker 2')
    expect($('marker-m2').getAttribute('aria-label')).toBe('Marker Marker 2, bar 5 beat 1')
    expect($('region-r1').getAttribute('aria-label')).toBe('Region Groove, bar 5 beat 1 to bar 13 beat 1')
    expect($('region-r1').style.left).toBe(`${16 * view.pixelsPerBeat}px`)
    expect($('region-r1').style.width).toBe(`${32 * view.pixelsPerBeat}px`)
  })

  it('moves the playhead to one that is clicked, which is also what Enter does on a button', () => {
    const { row, $, calls } = build()
    row.draw({ markers: MARKERS, regions: REGIONS, width: 800 })
    $('region-r1').click()
    $('marker-m1').click()
    expect(calls).toEqual([['seek', 16], ['seek', 0]])
  })

  it('removes one on Delete', () => {
    const { row, $, calls, key } = build()
    row.draw({ markers: MARKERS, regions: REGIONS, width: 800 })
    key($('region-r1'), 'Delete')
    expect(calls).toEqual([['remove', 'region', 'r1']])
  })

  it('keeps the focus in the row after a removal: on the next along, or the one before the last', () => {
    const { document, window, view } = build()
    // linkedom keeps no activeElement, so the element last given the focus is recorded instead.
    let focused = null
    window.HTMLElement.prototype.focus = function () { focused = this.id }
    // A row whose removal redraws it, as the page's does.
    let markers = [{ id: 'a', atBeat: 0, label: 'A' }, { id: 'b', atBeat: 4, label: 'B' }, { id: 'c', atBeat: 8, label: 'C' }]
    const row = createMarkerRow(document, {
      view, bpb: () => 4, onSeek () {}, onRename () {},
      onRemove: (kind, id) => { markers = markers.filter(m => m.id !== id); row.draw({ markers, regions: [], width: 800 }) }
    })
    document.body.replaceChildren(row.element)
    row.draw({ markers, regions: [], width: 800 })
    const press = (id, key) => document.getElementById(id).dispatchEvent(Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key }))
    press('marker-a', 'Delete')
    expect(focused).toBe('marker-b')
    press('marker-c', 'Backspace')
    expect(focused).toBe('marker-b')
  })

  it('renames one in place on F2: Enter keeps the name, and clearing it gives the name back', () => {
    const { row, $, calls, key, document } = build()
    row.draw({ markers: MARKERS, regions: REGIONS, width: 800 })
    key($('marker-m1'), 'F2')
    const field = document.querySelector('.marker-rename')
    expect(field.value).toBe('Intro')
    expect($('marker-m1').hidden).toBe(true)
    field.value = '  Drop '
    key(field, 'Enter')
    expect(document.querySelector('.marker-rename')).toBe(null)
    expect($('marker-m1').hidden).toBe(false)
    key($('marker-m1'), 'F2')
    document.querySelector('.marker-rename').value = ''
    key(document.querySelector('.marker-rename'), 'Enter')
    expect(calls).toEqual([['rename', 'marker', 'm1', 'Drop'], ['rename', 'marker', 'm1', null]])
  })

  it('changes nothing when a rename is cancelled with Escape, or kept unchanged', () => {
    const { row, $, calls, key, document } = build()
    row.draw({ markers: MARKERS, regions: REGIONS, width: 800 })
    $('region-r1').dispatchEvent(new (document.defaultView.Event)('dblclick'))
    document.querySelector('.marker-rename').value = 'Something else'
    key(document.querySelector('.marker-rename'), 'Escape')
    key($('region-r1'), 'F2')
    key(document.querySelector('.marker-rename'), 'Enter')
    expect(calls).toEqual([])
  })

  it('keeps an open rename through a redraw', () => {
    const { row, $, key, document } = build()
    row.draw({ markers: MARKERS, regions: REGIONS, width: 800 })
    key($('marker-m1'), 'F2')
    row.draw({ markers: MARKERS, regions: REGIONS, width: 900 })
    expect(document.querySelector('.marker-rename')).not.toBe(null)
  })

  it('offers Go to, Rename and Remove in the menu', () => {
    const { row, $, window, menu, calls } = build({ withMenu: true })
    row.draw({ markers: MARKERS, regions: REGIONS, width: 800 })
    $('marker-m1').dispatchEvent(Object.assign(new window.Event('contextmenu', { bubbles: true, cancelable: true }), { button: 2, clientX: 5, clientY: 5 }))
    const items = [...menu.element.querySelectorAll('button')]
    expect(items.map(b => b.textContent.trim())).toEqual(['Go to', 'Rename', 'Remove'])
    items[0].click()
    expect(calls).toEqual([['seek', 0]])
  })

  it('refuses to be built without a way to seek, rename or remove', () => {
    const { document } = parseHTML('<html><body></body></html>')
    expect(() => createMarkerRow(document, { view: new TimeView(), bpb: () => 4, onSeek: () => {}, onRename: () => {} })).toThrow(/onRemove/)
  })
})

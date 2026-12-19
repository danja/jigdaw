// src/ui/MarkerRow.js
//
// The markers and regions above the ruler: what a DAW shows as the shape of a piece ("Intro", "Riser", "Drop") before
// any lane. Markers have a lane and regions a lane under it, so a marker at a region's start never covers its name; each
// lane is left out while it has nothing in it. Each is a button, so it is reachable by Tab and names itself with where it is. Enter or a click moves the
// playhead to it, a double click or F2 renames it in place, Delete removes it, and the menu offers the same three. The
// row is left out while there is nothing to show; Marker and Region in the tools above the lanes add the first.
//
// It sends requests through its callbacks and never edits the model.

import { barBeat } from './ClipText.js'
import { attachMenu } from './ContextMenu.js'

/**
 * `onSeek(beat)` moves the playhead; `onRename(kind, id, label)` and `onRemove(kind, id)` change a marker or a region,
 * where `kind` is 'marker' or 'region'. `menu` is the page's context menu, or null.
 */
/** The height of one lane, markers or regions; index.html draws them at this height. */
export const LANE_PX = 28

export function createMarkerRow (document, { view, bpb, onSeek, onRename, onRemove, menu = null }) {
  for (const [name, fn] of Object.entries({ onSeek, onRename, onRemove, bpb })) {
    if (typeof fn !== 'function') throw new Error(`createMarkerRow needs ${name}`)
  }
  const ppb = () => view.pixelsPerBeat
  const element = document.createElement('div')
  element.className = 'timeline-markers'
  element.setAttribute('role', 'group')
  element.setAttribute('aria-label', 'Markers and regions')
  element.hidden = true
  const lane = kind => {
    const div = document.createElement('div')
    div.className = `${kind}-lane`
    return div
  }
  const markerLane = lane('marker')
  const regionLane = lane('region')
  element.append(markerLane, regionLane)
  // The item being renamed, so a redraw while the field is open does not take it away.
  let editing = null

  /** A label for one with no name of its own, by its place among its kind: "Marker 2". */
  const nameOf = (item, kind, index) => item.label || `${kind === 'region' ? 'Region' : 'Marker'} ${index + 1}`

  function rename (button, kind, item, name) {
    const field = document.createElement('input')
    field.type = 'text'
    field.className = 'marker-rename'
    field.value = item.label ?? ''
    field.placeholder = name
    field.setAttribute('aria-label', `Name of ${kind} ${name}. Enter keeps it, Escape cancels.`)
    field.style.left = button.style.left
    field.style.top = `${button.parentElement?.offsetTop ?? 0}px`
    field.style.width = `${Math.max(120, button.offsetWidth || 0)}px`
    editing = { kind, id: item.id }
    let done = false
    const finish = keep => {
      if (done) return
      done = true
      editing = null
      const label = field.value.trim()
      field.remove()
      button.hidden = false
      button.focus()
      if (keep && label !== (item.label ?? '')) onRename(kind, item.id, label === '' ? null : label)
    }
    field.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); finish(true) }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false) }
    })
    field.addEventListener('blur', () => finish(true))
    button.hidden = true
    element.append(field)
    field.focus()
    field.select()
  }

  /**
   * Remove one and keep the keyboard where it was: on the next along the same lane, or the one before when it was the last,
   * or failing both on the arrangement, which can be scrolled and tabbed from. The redraw that follows a removal replaces
   * every button, so the neighbour is found again by its id.
   */
  function remove (button, kind, item) {
    const near = button.nextElementSibling ?? button.previousElementSibling
    const nearId = near?.id ?? null
    onRemove(kind, item.id)
    const target = (nearId && document.getElementById(nearId)) || element.closest('.timeline-scroll')
    if (target && typeof target.focus === 'function') target.focus()
  }

  function itemButton (kind, item, index) {
    const start = kind === 'region' ? item.startBeat : item.atBeat
    const name = nameOf(item, kind, index)
    const button = document.createElement('button')
    button.type = 'button'
    button.className = kind
    button.id = `${kind}-${item.id}`
    button.style.left = `${start * ppb()}px`
    if (kind === 'region') button.style.width = `${Math.max(1, item.lengthBeats * ppb())}px`
    button.textContent = name
    const where = kind === 'region'
      ? `${barBeat(start, bpb())} to ${barBeat(start + item.lengthBeats, bpb())}`
      : barBeat(start, bpb())
    button.setAttribute('aria-label', `${kind === 'region' ? 'Region' : 'Marker'} ${name}, ${where}`)
    button.title = `${name}, ${where}. Enter goes there, F2 renames, Delete removes.`
    button.addEventListener('click', () => onSeek(start))
    button.addEventListener('dblclick', () => rename(button, kind, item, name))
    button.addEventListener('keydown', event => {
      if (event.key === 'F2') { event.preventDefault(); rename(button, kind, item, name) }
      else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(button, kind, item) }
    })
    if (menu) {
      attachMenu(button, menu, () => [
        { label: 'Go to', run: () => onSeek(start) },
        { label: 'Rename', run: () => rename(button, kind, item, name) },
        '-',
        { label: 'Remove', danger: true, run: () => remove(button, kind, item) }
      ])
    }
    return button
  }

  return {
    element,
    /** The height of what is drawn, in CSS pixels, so the rows stuck under it know where to sit. */
    height: () => (markerLane.hidden ? 0 : LANE_PX) + (regionLane.hidden ? 0 : LANE_PX),
    /** Draw `markers` ({ id, atBeat, label }) and `regions` ({ id, startBeat, lengthBeats, label }) across `width` pixels. */
    draw ({ markers, regions, width }) {
      element.hidden = markers.length === 0 && regions.length === 0
      markerLane.hidden = markers.length === 0
      regionLane.hidden = regions.length === 0
      element.style.width = `${width}px`
      if (editing) return
      const byStart = (a, b) => a[1] - b[1] || String(a[0].id).localeCompare(String(b[0].id))
      // Each kind is numbered in order along the timeline.
      const ordered = kind => (kind === 'region' ? regions : markers)
        .map(item => [item, kind === 'region' ? item.startBeat : item.atBeat]).sort(byStart).map(([item]) => item)
      markerLane.replaceChildren(...ordered('marker').map((m, i) => itemButton('marker', m, i)))
      regionLane.replaceChildren(...ordered('region').map((r, i) => itemButton('region', r, i)))
    }
  }
}

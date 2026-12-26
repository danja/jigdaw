// src/ui/RazorArea.js
//
// A stretch of time across some tracks, chosen to be edited as one: the razor area. REAPER draws it with a right drag, where a browser opens
// its menu, so here the Razor button in the toolbar turns a drag on the lanes, over clips too, into one. From the keyboard it is made
// from the time selection, on a track's menu, and then moved and stretched with the arrows.
//
// A drag that starts on the area moves it with what is in it, or with Ctrl (Cmd) a copy of that, to another time and to other tracks. Alt with the arrows is the
// same move from the keyboard.
//
// The part on the first track is a button, which says what the area covers and opens its actions. The other parts are the same thing
// drawn again and are hidden from a screen reader. It is not in the session: like a selection, it is no edit and has no undo.
import { barBeat } from './ClipText.js'
import { attachMenu } from './ContextMenu.js'

const MIN_DRAG_PX = 4

/**
 * `rows()` gives the rows of the tracks on show from the top, each `{ id, lane }`. `snapBeat` is the timeline's, and `step()` its grid in beats.
 * `actions` are `{ onCopy, onCut, onPaste, onDelete, onClose, onSplit, onExport }`, each called with the area, `canPaste()`, `automation(area)`, which is
 * whether automation goes with it or null where there is none on its tracks, `onAutomation(on)`, and
 * `onMove(area, { startBeat, trackTo, copy })`, which gives back whether it was done: `trackTo(id)` is where each of its tracks goes. `say(text)` is for a screen reader.
 */
export function createRazorArea (document, { container, view, bars, step, snapBeat, rows, labelOf, menu, say, actions }) {
  let area = null
  let tool = false
  const parts = new Map()
  const main = document.createElement('button')
  main.type = 'button'
  main.id = 'razor-area'
  main.className = 'razor'
  main.setAttribute('aria-haspopup', 'menu')

  const words = () => {
    const names = area.trackIds.map(labelOf)
    return `Razor area, ${barBeat(area.fromBeat, bars())} to ${barBeat(area.toBeat, bars())}, on ${names.length > 4 ? `${names.length} tracks` : names.join(', ')}`
  }
  const menuItems = () => [
    { label: 'Copy', hint: 'Ctrl+C', run: () => actions.onCopy(area) },
    { label: 'Cut', hint: 'Ctrl+X', run: () => actions.onCut(area) },
    ...(actions.canPaste() ? [{ label: 'Paste at the playhead', hint: 'Ctrl+V', run: () => actions.onPaste(area) }] : []),
    { label: 'Delete', hint: 'Delete', run: () => actions.onDelete(area) },
    { label: 'Delete and close the gap', hint: 'Ctrl+Shift+Delete', run: () => actions.onClose(area) },
    { label: 'Split at both edges', hint: 'S', run: () => actions.onSplit(area) },
    '-',
    ...(actions.automation(area) === null ? [] : [{ label: 'Take automation along', checked: actions.automation(area), run: () => actions.onAutomation(!actions.automation(area)) }]),
    { label: 'Export', run: () => actions.onExport(area) },
    { label: 'Clear the area', hint: 'Escape', run: () => clear() }
  ]
  function openMenu () {
    if (!area || !menu) return
    const box = main.getBoundingClientRect()
    menu.open(menuItems(), { x: Math.max(box.left, 0) + 8, y: box.bottom - 4, from: main })
  }
  main.addEventListener('click', openMenu)

  function partFor (id) {
    if (!parts.has(id)) {
      const part = document.createElement('div')
      part.className = 'razor'
      part.setAttribute('aria-hidden', 'true')
      part.addEventListener('click', openMenu)
      if (menu) attachMenu(part, menu, menuItems)
      parts.set(id, part)
    }
    return parts.get(id)
  }
  if (menu) attachMenu(main, menu, menuItems)

  /** Put the area over the lanes, which are emptied at every redraw. Tracks that have gone leave it. */
  function draw () {
    const focused = document.activeElement === main
    for (const part of [main, ...parts.values()]) part.remove()
    if (!area) { parts.clear(); return }
    const shown = rows()
    const [first] = shown.filter(r => area.trackIds.includes(r.id))
    for (const { id, lane } of shown) {
      if (!area.trackIds.includes(id)) continue
      const part = id === first.id ? main : partFor(id)
      part.style.left = `${area.fromBeat * view.pixelsPerBeat}px`
      part.style.width = `${(area.toBeat - area.fromBeat) * view.pixelsPerBeat}px`
      lane.append(part)
    }
    main.setAttribute('aria-label', words())
    if (focused) main.focus({ preventScroll: true })
  }

  function set (next, { focus = false } = {}) {
    area = next
    draw()
    if (area && focus) main.focus({ preventScroll: true })
  }

  function clear () {
    if (!area) return
    const [first] = area.trackIds
    const focused = document.activeElement === main
    set(null)
    say('Razor area cleared')
    if (focused) document.getElementById(`show-track-${first}`)?.focus()
  }

  function change (next) {
    const { fromBeat, toBeat, trackIds } = { ...area, ...next }
    if (fromBeat < 0 || !(toBeat - fromBeat > 1e-6) || trackIds.length === 0) return
    set({ fromBeat, toBeat, trackIds })
    say(words())
  }

  const placesOf = (order, ids) => order.flatMap((id, i) => ids.includes(id) ? [i] : [])

  /** The area `from` moved so many beats and tracks, as far as there is room. Tracks that are not on show have no place, and keep their own. */
  function shifted (from, beats, tracks) {
    const order = rows().map(r => r.id)
    const places = placesOf(order, from.trackIds)
    const by = places.length < from.trackIds.length ? 0 : Math.max(-places[0], Math.min(order.length - 1 - places.at(-1), tracks))
    const trackTo = id => by === 0 ? id : order[order.indexOf(id) + by]
    const fromBeat = Math.max(0, from.fromBeat + beats)
    return { trackTo, area: { fromBeat, toBeat: fromBeat + from.toBeat - from.fromBeat, trackIds: from.trackIds.map(trackTo) } }
  }
  const same = (a, b) => a.fromBeat === b.fromBeat && a.trackIds.every((id, i) => id === b.trackIds[i])

  /** Take what is in `from` along to where `to` is, or leave the area where it was. */
  function carry (from, { trackTo, area: to }, copy) {
    if (same(from, to)) { set(from); return }
    if (!actions.onMove(from, { startBeat: to.fromBeat, trackTo, copy })) { set(from); return }
    set(to, { focus: true })
    say(`${copy ? 'Copied' : 'Moved'}. ${words()}`)
  }

  /** Every track of the area one place up or down, or, with `stretch`, one more or one fewer at its lower end. */
  function byTrack (delta, stretch) {
    const order = rows().map(r => r.id)
    const places = placesOf(order, area.trackIds)
    if (places.length === 0) return
    if (stretch) {
      const last = places.at(-1)
      if (delta > 0 && last + 1 < order.length) change({ trackIds: [...area.trackIds, order[last + 1]] })
      if (delta < 0) change({ trackIds: area.trackIds.filter(id => id !== order[last]) })
    } else if (places[0] + delta >= 0 && places.at(-1) + delta < order.length) change({ trackIds: places.map(i => order[i + delta]) })
  }

  main.addEventListener('keydown', event => {
    const { key } = event
    const did = () => { event.preventDefault(); event.stopPropagation() }
    if (event.altKey) {
      const [beats, tracks] = { ArrowLeft: [-step(), 0], ArrowRight: [step(), 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key] ?? []
      if (beats === undefined || event.shiftKey || event.ctrlKey || event.metaKey) return
      did()
      carry(area, shifted(area, beats, tracks), false)
      return
    }
    if (event.ctrlKey || event.metaKey) {
      if (event.shiftKey) {
        if (key === 'Delete' || key === 'Backspace') { did(); actions.onClose(area) }
        return
      }
      const run = { c: actions.onCopy, x: actions.onCut, v: actions.onPaste }[String(key).toLowerCase()]
      if (run) { did(); run(area) }
      return
    }
    if (key === 'Delete' || key === 'Backspace') { did(); actions.onDelete(area) }
    else if (key === 'Escape') { did(); clear() }
    else if (String(key).toLowerCase() === 's' && !event.shiftKey) { did(); actions.onSplit(area) }
    else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      did()
      const by = step() * (key === 'ArrowRight' ? 1 : -1)
      change(event.shiftKey ? { toBeat: area.toBeat + by } : { fromBeat: area.fromBeat + by, toBeat: area.toBeat + by })
    } else if (key === 'ArrowUp' || key === 'ArrowDown') { did(); byTrack(key === 'ArrowDown' ? 1 : -1, event.shiftKey) }
  })

  // A drag on the area, or with the tool on anywhere on the lanes, is heard before the clips and the lanes hear it.
  let dragged = false
  const laneUnder = target => rows().find(r => r.lane.contains(target)) ?? null
  container.addEventListener('pointerdown', event => {
    dragged = false
    const onArea = Boolean(event.target.closest?.('.razor'))
    const row = (tool || onArea) && event.button === 0 ? laneUnder(event.target) : null
    if (!row) return
    event.preventDefault()
    event.stopPropagation()
    const before = area
    const left = row.lane.getBoundingClientRect().left
    // The lane moves under the pointer when the box scrolls.
    const beatAt = e => Math.max(0, snapBeat((e.clientX - row.lane.getBoundingClientRect().left) / view.pixelsPerBeat, e))
    const from = beatAt(event)
    const origin = { x: event.clientX - left, y: event.clientY }
    const height = e => rows().findLastIndex(({ lane }) => lane.getBoundingClientRect().top <= e.clientY)
    const startRow = height(event)
    // Its start goes to the grid, and its length stays.
    function movedBy (e) {
      const beats = (e.clientX - row.lane.getBoundingClientRect().left - origin.x) / view.pixelsPerBeat
      return shifted(before, Math.max(0, snapBeat(before.fromBeat + beats, e)) - before.fromBeat, Math.max(0, height(e)) - startRow)
    }
    const move = e => {
      if (!dragged && Math.hypot(e.clientX - left - origin.x, e.clientY - origin.y) < MIN_DRAG_PX) return
      dragged = true
      if (onArea) { set(movedBy(e).area); return }
      const to = beatAt(e)
      const [top, bottom] = [origin.y, e.clientY].sort((a, b) => a - b)
      const over = rows().filter(({ id, lane }) => { const box = lane.getBoundingClientRect(); return id === row.id || (box.bottom > top && box.top < bottom) })
      set(to === from ? null : { fromBeat: Math.min(from, to), toBeat: Math.max(from, to), trackIds: over.map(r => r.id) })
    }
    const stop = () => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', cancel)
      document.removeEventListener('keydown', escape, true)
    }
    function up (e) {
      if (dragged) move(e)
      stop()
      if (dragged && onArea) carry(before, movedBy(e), e.ctrlKey || e.metaKey)
      else if (dragged && area) { main.focus({ preventScroll: true }); say(words()) }
      // A press without a drag lets the area go, unless it is on the area, where the click opens its actions.
      else if (!dragged && !onArea) clear()
    }
    function cancel () { stop(); set(before) }
    function escape (e) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      dragged = true
      cancel()
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', cancel)
    document.addEventListener('keydown', escape, true)
  }, true)
  // The click and the double click that follow would open a clip or add one. One made with a key has no `detail`, and is let through.
  for (const type of ['click', 'dblclick']) {
    container.addEventListener(type, event => {
      if (!event.detail || !laneUnder(event.target)) return
      if (dragged || (tool && !event.target.closest?.('.razor'))) { event.preventDefault(); event.stopPropagation() }
    }, true)
  }

  return {
    draw,
    set,
    clear,
    get area () { return area },
    /** Whether a drag on the lanes draws an area. */
    use (on) { tool = on; container.classList.toggle('razoring', on) },
    /** Forget the tracks for which `exists(id)` is false, and the area with the last of them. */
    prune (exists) {
      if (!area || area.trackIds.every(exists)) return
      const trackIds = area.trackIds.filter(exists)
      area = trackIds.length ? { ...area, trackIds } : null
    }
  }
}

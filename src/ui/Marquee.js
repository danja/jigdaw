// src/ui/Marquee.js
//
// Choosing clips with a box. A drag that starts in the empty space below the tracks draws a rectangle, and every clip it
// touches becomes the selection, or is added to it with Shift held. Reaper puts this on the right drag, where a browser
// opens the context menu, so here it starts from empty space instead (the maintainer's choice, 2026-12-19). A click there
// without a drag does nothing. Escape during the drag puts the selection back as it was.
//
// A second way, never the only one: Shift with a click, and Shift with the arrow keys on a track, choose several already.
// The space is for the pointer alone and is hidden from a screen reader; what was chosen is said in `say`.
//
// The move and the release are heard on the document, so a box dragged past the timeline's edge still ends.

const MIN_DRAG_PX = 4

/**
 * `space` is the element a drag starts on; `container` is the positioned element the box is drawn in (it scrolls, so the
 * box is placed in its content's coordinates). `clips()` lists the clip buttons, each with the id `clip-<id>`.
 */
export function attachMarquee (space, { document, container, selection, clips, say }) {
  space.setAttribute('aria-hidden', 'true')
  space.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target !== space) return
    event.preventDefault()
    const adding = event.shiftKey
    const before = { kind: selection.kind, ids: selection.ids }
    const origin = { x: event.clientX, y: event.clientY }
    let box = null
    let moved = false

    const rectOf = e => ({
      left: Math.min(origin.x, e.clientX),
      right: Math.max(origin.x, e.clientX),
      top: Math.min(origin.y, e.clientY),
      bottom: Math.max(origin.y, e.clientY)
    })
    const touched = r => clips().filter(button => {
      const c = button.getBoundingClientRect()
      return c.right >= r.left && c.left <= r.right && c.bottom >= r.top && c.top <= r.bottom
    }).map(button => button.id.replace(/^clip-/, ''))

    const choose = ids => {
      if (adding && before.kind === 'clip') selection.set('clip', [...new Set([...before.ids, ...ids])])
      else selection.set('clip', ids)
    }

    const move = e => {
      if (!moved && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < MIN_DRAG_PX) return
      moved = true
      const r = rectOf(e)
      if (!box) {
        box = document.createElement('div')
        box.className = 'marquee'
        box.setAttribute('aria-hidden', 'true')
        container.append(box)
      }
      // Drawn in the container's content, which scrolls under it.
      const at = container.getBoundingClientRect()
      box.style.left = `${r.left - at.left + container.scrollLeft}px`
      box.style.top = `${r.top - at.top + container.scrollTop}px`
      box.style.width = `${r.right - r.left}px`
      box.style.height = `${r.bottom - r.top}px`
      choose(touched(r))
    }
    const stop = () => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('keydown', cancel)
      box?.remove()
    }
    function up (e) {
      if (moved) {
        move(e)
        const n = touched(rectOf(e)).length
        say(`${n} clip${n === 1 ? '' : 's'} in the box, ${selection.kind === 'clip' ? selection.size : 0} chosen`)
      }
      stop()
    }
    function cancel (e) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      stop()
      if (before.kind === null) selection.clear()
      else selection.set(before.kind, before.ids)
      say('Box cancelled')
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
    document.addEventListener('keydown', cancel)
  })
}

// src/ui/LoopRow.js
//
// The loop under the ruler: a brace with a handle at each end, and the row a drag on
// draws a new loop in. A drag on the brace moves the whole loop, keeping its length, as
// dragging a time selection does in Reaper; Alt with Left or Right on either edge is the
// same move from the keyboard. It sends one range through `onSetLoop` and never edits the model.
//
// The same two drags are lent to an empty track lane (`drawFrom`, `moveFrom`): in Reaper a drag there selects time, and with
// Shift moves the time selection, and the loop is linked to the time selection (both read from a running REAPER on
// 2026-12-19). Jiggy's loop range is its time selection, so a drag on a lane sets the loop.

import { barBeat } from './ClipText.js'
import { uniformBars } from '../model/Bars.js'

export function createLoopRow (document, { view, bpb, bars = () => uniformBars(bpb()), onSetLoop, snapBeat }) {
  const ppb = () => view.pixelsPerBeat
  const loopRow = document.createElement('div')
  loopRow.className = 'timeline-loop'
  loopRow.setAttribute('role', 'group')
  const brace = document.createElement('div')
  brace.className = 'loop-brace'
  brace.setAttribute('aria-hidden', 'true')
  const braceText = document.createElement('span')
  brace.append(braceText)
  const handle = edge => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `loop-handle loop-${edge}`
    button.id = `loop-${edge}`
    return button
  }
  const startHandle = handle('start')
  const endHandle = handle('end')
  loopRow.append(brace, startHandle, endHandle)
  let loopNow = { start: 0, end: 0, enabled: false }

  const minLoop = () => view.step(bpb()) ?? 0.25
  const x = e => e.clientX - loopRow.getBoundingClientRect().left

  function drawLoop (loop, width) {
    loopNow = loop ?? { start: 0, end: 0, enabled: false }
    const set = loopNow.end > loopNow.start
    loopRow.style.width = `${width}px`
    loopRow.setAttribute('aria-label', set ? `Loop, ${loopNow.enabled ? 'on' : 'off'}` : 'Loop, not set')
    brace.hidden = !set
    startHandle.hidden = !set
    endHandle.hidden = !set
    if (!set) {
      braceText.textContent = ''
      return
    }
    brace.style.left = `${loopNow.start * ppb()}px`
    brace.style.width = `${(loopNow.end - loopNow.start) * ppb()}px`
    brace.classList.toggle('on', loopNow.enabled)
    braceText.textContent = loopNow.enabled ? 'Loop on' : 'Loop off'
    startHandle.style.left = `${loopNow.start * ppb() - 22}px`
    endHandle.style.left = `${loopNow.end * ppb() - 22}px`
    startHandle.setAttribute('aria-label', `Loop start, ${barBeat(loopNow.start, bars())}. Left and Right move it, with Alt the whole loop.`)
    endHandle.setAttribute('aria-label', `Loop end, ${barBeat(loopNow.end, bars())}. Left and Right move it, with Alt the whole loop.`)
  }

  /** Send one range, refusing one that would end at or before its start. */
  function sendLoop (start, end) {
    const lo = Math.max(0, Math.min(start, end))
    const hi = Math.max(start, end)
    if (hi - lo < minLoop() - 1e-9) return
    if (lo === loopNow.start && hi === loopNow.end) return
    onSetLoop({ start: lo, end: hi })
  }

  /** Move the whole loop by `beats`, keeping its length; it stops at zero rather than shortening. */
  function shift (beats) {
    const length = loopNow.end - loopNow.start
    const start = Math.max(0, loopNow.start + beats)
    sendLoop(start, start + length)
  }

  /**
   * Move the whole loop with the pointer from `event`, keeping its length. Its start snaps and the end follows. Nothing
   * happens without a loop to move.
   */
  function moveFrom (event) {
    if (!(loopNow.end > loopNow.start)) return
    event.preventDefault()
    const length = loopNow.end - loopNow.start
    const from = loopNow.start
    const originX = event.clientX
    const startAt = e => Math.max(0, snapBeat(from + (e.clientX - originX) / ppb(), e))
    const move = e => { brace.style.left = `${startAt(e) * ppb()}px` }
    const up = e => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      const start = startAt(e)
      sendLoop(start, start + length)
      drawLoop(loopNow, parseFloat(loopRow.style.width))
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
  }

  // A drag on the brace moves the loop.
  brace.addEventListener('pointerdown', event => {
    if (event.button !== 0) return
    event.stopPropagation()
    moveFrom(event)
  })

  for (const [edge, button] of [['start', startHandle], ['end', endHandle]]) {
    const other = () => (edge === 'start' ? loopNow.end : loopNow.start)
    const put = beat => (edge === 'start' ? sendLoop(beat, other()) : sendLoop(other(), beat))
    button.addEventListener('keydown', event => {
      const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
      if (direction === 0) return
      event.preventDefault()
      const step = event.shiftKey ? bpb() : (view.step(bpb()) ?? 1)
      if (event.altKey) { shift(direction * step); return }
      put(Math.max(0, (edge === 'start' ? loopNow.start : loopNow.end) + direction * step))
    })
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      const from = edge === 'start' ? loopNow.start : loopNow.end
      const originX = event.clientX
      const beatAt = e => snapBeat(from + (e.clientX - originX) / ppb(), e)
      const move = e => {
        // Shown while dragging; sent once, on release.
        const beat = beatAt(e)
        const lo = edge === 'start' ? beat : loopNow.start
        const hi = edge === 'start' ? loopNow.end : beat
        if (hi > lo) {
          brace.style.left = `${lo * ppb()}px`
          brace.style.width = `${(hi - lo) * ppb()}px`
          button.style.left = `${beat * ppb() - 22}px`
        }
      }
      const up = e => {
        document.removeEventListener('pointermove', move)
        document.removeEventListener('pointerup', up)
        put(beatAt(e))
        drawLoop(loopNow, parseFloat(loopRow.style.width))
      }
      document.addEventListener('pointermove', move)
      document.addEventListener('pointerup', up)
    })
  }

  /**
   * Draw a new loop with the pointer from `event`. `beatAt(e)` is the snapped beat under the pointer, measured from whatever
   * was pressed (this row, or a lane). A click that does not move sends nothing, so a double click on a lane still adds a clip.
   */
  function drawFrom (event, beatAt = e => snapBeat(x(e) / ppb(), e)) {
    event.preventDefault()
    const from = beatAt(event)
    const move = e => {
      const to = beatAt(e)
      brace.hidden = false
      brace.classList.remove('on')
      brace.style.left = `${Math.min(from, to) * ppb()}px`
      brace.style.width = `${Math.abs(to - from) * ppb()}px`
    }
    const up = e => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      sendLoop(from, beatAt(e))
      drawLoop(loopNow, parseFloat(loopRow.style.width))
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
  }

  // A drag on the empty row draws a loop.
  loopRow.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target !== loopRow) return
    drawFrom(event)
  })

  return { element: loopRow, draw: drawLoop, drawFrom, moveFrom }
}

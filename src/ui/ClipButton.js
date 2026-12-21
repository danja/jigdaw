// src/ui/ClipButton.js
//
// One clip on a lane: a button that names itself, is moved and resized by the pointer or the keyboard, and
// draws its waveform. It holds no state of the timeline's. What it needs from there (the scale, the shared
// time view, the selection and the handlers that send a request to the dispatcher) is handed in, the same
// split as Dial.js and Tabs.js.
//
// A drag listens for the move and the release on the document once the pointer is down, not on the button: a
// drag that stops at the button's own edge is the failure CLAUDE.md names.
import { describeClip } from './ClipText.js'
import { attachMenu } from './ContextMenu.js'
import { renameInPlace } from './RenameField.js'
import { playedContent, oneMoreRepeat } from '../model/ClipLoop.js'

/**
 * `ppb()` is the current pixels per beat, a function because zoom changes it. The handlers are Timeline's own
 * (see createTimeline): onMove, onResize, onOpen, onRemove, onSplit, onDuplicate, onMute, onCopy, onCut, onPaste,
 * onLock and onTrim. `menu` is the page's context menu (ContextMenu.js), or null for none.
 *
 * A clip can be repeated to fill more time (`onRepeat(clipId, lengthBeats)`, src/model/ClipLoop.js): by dragging the loop handle
 * at its top right, by R (one more pattern), and from the menu, which can also stop the repeating (`onStopRepeat(clipId)`). Without
 * `onRepeat` there is none of it. A locked clip has no loop handle, since it would only be refused.
 *
 * `onRename(clipId, label)` names a clip, or takes its name away with null: F2 or the menu opens a field over the clip.
 * Without it a clip cannot be renamed here.
 */
export function createClipButton (document, { ppb, view, selection, onMove, onResize, onOpen, onRemove, onSplit, onDuplicate, onMute, onCopy, onCut, onPaste, onLock, onTrim, onRepeat = null, onStopRepeat = null, onRename = null, menu = null }) {
  // `bars` is the project's bar map, for where the clip says it is and for snapping to the bar; `beatsPerBar` steps a nudge.
  function clipButton (clip, { beatsPerBar, bars = beatsPerBar, playsIntoNothing, peaks, problem, color = null }) {
    const button = document.createElement('button')
    button.type = 'button'
    button.id = `clip-${clip.id}`
    button.className = `clip clip-${clip.kind}${playsIntoNothing ? ' clip-orphan' : ''}${clip.muted ? ' clip-muted' : ''}${clip.locked ? ' clip-locked' : ''}`
    button.style.left = `${clip.startBeat * ppb()}px`
    button.style.width = `${clip.lengthBeats * ppb()}px`
    // Read by a drag of another selected clip, which moves this one with it.
    button.dataset.startBeat = String(clip.startBeat)
    const description = describeClip(clip, { bars, playsIntoNothing, color }) + (problem ? `, cannot play: ${problem}` : '')
    button.setAttribute('aria-label', description)
    button.title = description
    // Shown as well as said: a clip that plays into nothing, or cannot play,
    // is marked in text, not only by a colour.
    const content = clip.kind === 'midi' ? `${clip.notes.length}♪${playsIntoNothing ? ' !' : ''}` : `∿${problem ? ' !' : ''}`
    let text = clip.label ? `${clip.label} ${content}` : content
    if (problem) button.classList.add('clip-orphan')
    // The colour is a person's mark, said in the spoken name too, never the only thing telling clips apart.
    if (color) { button.classList.add('clip-colored'); button.style.setProperty('--clip-color', color) }
    // Said in the label as well as faded, so it is not colour or opacity alone.
    if (clip.muted) text = `\u2298 ${text}`
    if (clip.locked) text = `\u25A3 ${text}`
    // In an element of its own, on a background, so it stays readable over the notes drawn under it.
    const words = document.createElement('span')
    words.className = 'clip-text'
    words.textContent = text
    button.append(words)
    // Where the pattern comes round again, as a line, so a repeated clip reads as repeats and not as one long clip.
    if (clip.loopBeats && clip.loopBeats < clip.lengthBeats) {
      const every = clip.loopBeats * ppb()
      button.classList.add('clip-looped')
      button.style.backgroundImage = `repeating-linear-gradient(to right, transparent 0, transparent ${every - 1}px, var(--loop-line) ${every - 1}px, var(--loop-line) ${every}px)`
    }
    if (peaks) button.append(waveform(peaks, clip.loopBeats && clip.loopBeats < clip.lengthBeats ? clip.lengthBeats / clip.loopBeats : 1))
    else if (clip.kind === 'midi' && clip.notes.length > 0) button.append(noteGlyph(clip))

    const rename = () => renameInPlace(document, {
      target: button, current: clip.label, placeholder: 'Clip name', name: `clip ${clip.label ?? 'with no name'}`,
      onDone: label => onRename(clip.id, label)
    })
    button.addEventListener('keydown', event => {
      if (onRename && event.key === 'F2' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        event.preventDefault()
        rename()
        return
      }
      const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
      if (direction !== 0) {
        event.preventDefault()
        // One grid step, or a beat when snapping is off: an arrow key that moved
        // by nothing would do nothing.
        const step = direction * (view.step(beatsPerBar) ?? 1)
        if (event.shiftKey) {
          const length = clip.lengthBeats + step
          if (length > 0) onResize(clip.id, length)
        } else {
          const start = clip.startBeat + step
          if (start >= 0) onMove(clip.id, start)
        }
      } else if (event.key === ' ' && (event.ctrlKey || event.metaKey) && !event.altKey) {
        // Ctrl+Space adds the clip to the selection or takes it out, as Ctrl with a click does, and as Ctrl+Space does in a list on
        // every desktop: Space alone is the transport (docs/key-bindings.md). Enter still opens it.
        event.preventDefault()
        selection.toggle('clip', clip.id)
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        onRemove(clip.id)
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault()
        onSplit(clip.id)
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'd') {
        // Ctrl+D, Reaper's and Ableton's duplicate.
        event.preventDefault()
        onDuplicate(clip.id)
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'm') {
        // Alt+M, Reaper's item mute: M alone adds a marker.
        event.preventDefault()
        onMute(clip.id, !clip.muted)
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey && ['c', 'x', 'v'].includes(event.key.toLowerCase())) {
        event.preventDefault()
        const which = event.key.toLowerCase()
        if (which === 'c') onCopy(clip.id)
        else if (which === 'x') onCut(clip.id)
        else onPaste(clip.id)
      } else if (onRepeat && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'l') {
        // Ctrl+L, Ableton's loop: R alone is Reaper's loop on and off.
        event.preventDefault()
        onRepeat(clip.id, oneMoreRepeat(clip))
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'l') {
        event.preventDefault()
        onLock(clip.id, !clip.locked)
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey && (event.key === '[' || event.key === ']')) {
        event.preventDefault()
        onTrim(clip.id, event.key === '[' ? 'start' : 'end')
      }
    })
    button.addEventListener('click', event => {
      if (dragged) return
      // Shift or Ctrl adds to the selection; a plain click selects and opens.
      if (event.shiftKey || event.ctrlKey || event.metaKey) { selection.toggle('clip', clip.id); return }
      selection.set('clip', [clip.id])
      onOpen(clip.id)
    })
    // Right click, or the Menu key: the same actions the keys above make. A clip not yet selected is selected first, as the
    // menu acts on what is selected. A locked clip is protected from being cut, split, trimmed or deleted, so those are left out.
    if (menu) {
      attachMenu(button, menu, () => {
        if (!selection.has('clip', clip.id)) selection.set('clip', [clip.id])
        const editable = !clip.locked
        return [
          { label: clip.kind === 'midi' ? 'Open in the piano roll' : 'Select', run: () => onOpen(clip.id) },
          ...(onRename ? [{ label: 'Rename', hint: 'F2', run: rename }] : []),
          '-',
          ...(editable ? [{ label: 'Split at the playhead', hint: 'S', run: () => onSplit(clip.id) }] : []),
          { label: 'Duplicate', hint: 'Ctrl+D', run: () => onDuplicate(clip.id) },
          '-',
          { label: 'Copy', hint: 'Ctrl+C', run: () => onCopy(clip.id) },
          ...(editable ? [{ label: 'Cut', hint: 'Ctrl+X', run: () => onCut(clip.id) }] : []),
          { label: 'Paste at the playhead', hint: 'Ctrl+V', run: () => onPaste(clip.id) },
          '-',
          ...(onRepeat && editable
            ? [{ label: 'Repeat once more', hint: 'Ctrl+L', run: () => onRepeat(clip.id, oneMoreRepeat(clip)) },
                ...(onStopRepeat && clip.loopBeats ? [{ label: 'Stop repeating', run: () => onStopRepeat(clip.id) }] : []),
                '-']
            : []),
          { label: 'Mute', hint: 'Alt+M', checked: Boolean(clip.muted), run: () => onMute(clip.id, !clip.muted) },
          { label: 'Lock', hint: 'L', checked: Boolean(clip.locked), run: () => onLock(clip.id, !clip.locked) },
          ...(editable
            ? ['-',
                { label: 'Trim the start to the playhead', hint: '[', run: () => onTrim(clip.id, 'start') },
                { label: 'Trim the end to the playhead', hint: ']', run: () => onTrim(clip.id, 'end') },
                '-',
                { label: 'Delete', hint: 'Delete', danger: true, run: () => onRemove(clip.id) }]
            : [])
        ]
      })
    }
    const selected = selection.has('clip', clip.id)
    button.classList.toggle('selected', selected)
    button.setAttribute('aria-current', String(selected))

    const handle = document.createElement('span')
    handle.className = 'clip-resize'
    handle.setAttribute('aria-hidden', 'true')
    button.append(handle)
    // The left edge trims the start, keeping what is under the rest where it is, as Reaper's item edge does. Not read: [ and
    // the menu trim to the playhead from the keyboard.
    const trimHandle = document.createElement('span')
    trimHandle.className = 'clip-trim'
    trimHandle.setAttribute('aria-hidden', 'true')
    button.append(trimHandle)
    // The corner that repeats the clip. Drawn only where it can act, and not read: R and the menu do the same for a keyboard.
    let loopHandle = null
    if (onRepeat && !clip.locked) {
      loopHandle = document.createElement('span')
      loopHandle.className = 'clip-loop'
      loopHandle.setAttribute('aria-hidden', 'true')
      loopHandle.textContent = '\u21BB'
      button.append(loopHandle)
    }

    let dragged = false
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      const repeating = loopHandle !== null && event.target === loopHandle
      const resizing = event.target === handle || repeating
      const trimming = event.target === trimHandle
      const originX = event.clientX
      // Dragging one of several selected clips moves them all, the group keeping its shape (moveClips does the same on release).
      const group = !resizing && !trimming && selection.kind === 'clip' && selection.has('clip', clip.id)
        ? selection.ids.filter(id => id !== clip.id).map(id => document.getElementById(`clip-${id}`)).filter(Boolean)
        : []
      const earliest = Math.min(clip.startBeat, ...group.map(b => Number(b.dataset.startBeat)))
      dragged = false
      // Where the clip's edge lands: the pointer's movement in beats, on the
      // grid unless Alt is held. `min` is the shortest a clip may be.
      const step = view.step(beatsPerBar)
      const min = step ?? 0.25
      const end = clip.startBeat + clip.lengthBeats
      const target = e => {
        const at = (resizing ? end : clip.startBeat) + (e.clientX - originX) / ppb()
        return view.snap(at, bars, { bypass: e.altKey })
      }
      const place = e => {
        if (resizing) return { length: Math.max(min, target(e) - clip.startBeat) }
        // A trim only shortens, so the start stays between where it was and the shortest clip before the end.
        if (trimming) return { start: Math.min(end - min, Math.max(clip.startBeat, target(e))) }
        return { start: clip.startBeat + Math.max(target(e) - clip.startBeat, -earliest) }
      }
      const move = e => {
        const to = place(e)
        // A drag only once the clip has actually moved, so a click with a little jitter still opens it.
        if (resizing ? to.length !== clip.lengthBeats : to.start !== clip.startBeat) dragged = true
        // Shown while dragging; sent once, on release.
        if (resizing) button.style.width = `${to.length * ppb()}px`
        else if (trimming) { button.style.left = `${to.start * ppb()}px`; button.style.width = `${(end - to.start) * ppb()}px` } else {
          button.style.left = `${to.start * ppb()}px`
          for (const other of group) other.style.left = `${(Number(other.dataset.startBeat) + to.start - clip.startBeat) * ppb()}px`
        }
      }
      const up = e => {
        const to = place(e)
        if (repeating) { if (to.length !== clip.lengthBeats) onRepeat(clip.id, to.length) } else if (resizing) { if (to.length !== clip.lengthBeats) onResize(clip.id, to.length) } else if (trimming) { if (to.start !== clip.startBeat) onTrim(clip.id, 'start', to.start) } else if (to.start !== clip.startBeat) onMove(clip.id, to.start)
      }
      // Escape during a drag puts the clip back and sends nothing.
      const stop = () => {
        document.removeEventListener('pointermove', move)
        document.removeEventListener('pointerup', release)
        document.removeEventListener('keydown', cancel)
      }
      function release (e) { stop(); up(e) }
      function cancel (e) {
        if (e.key !== 'Escape') return
        e.preventDefault()
        stop()
        dragged = true
        button.style.left = `${clip.startBeat * ppb()}px`
        button.style.width = `${clip.lengthBeats * ppb()}px`
        for (const other of group) other.style.left = `${Number(other.dataset.startBeat) * ppb()}px`
      }
      document.addEventListener('pointermove', move)
      document.addEventListener('pointerup', release)
      document.addEventListener('keydown', cancel)
    })
    return button
  }

  /** A waveform, drawn and not read: the clip's own label says what it is. A looped clip's `peaks` are drawn `repeats` times. */
  function waveform (peaks, repeats) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('class', 'clip-wave')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('viewBox', `0 -1 ${peaks.length * repeats} 2`)
    svg.setAttribute('preserveAspectRatio', 'none')
    const path = document.createElementNS(ns, 'path')
    let d = ''
    for (let i = 0; i < peaks.length * repeats; i++) d += `M${i + 0.5} ${-peaks[i % peaks.length]}V${peaks[i % peaks.length]}`
    path.setAttribute('d', d)
    svg.append(path)
    return svg
  }

  /**
   * The notes as short lines, time across and pitch up, scaled to the clip's own range so even a one-octave
   * figure fills the height. One path per clip, because a song has thousands of notes; drawn and not read, as
   * the waveform is: the clip's label already gives the note count.
   */
  function noteGlyph (clip) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('class', 'clip-notes')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('viewBox', `0 0 ${clip.lengthBeats} 1`)
    svg.setAttribute('preserveAspectRatio', 'none')
    let low = Infinity
    let high = -Infinity
    // What plays, repeats included, so a repeated clip shows its notes coming round and not only the first pattern.
    const { notes } = playedContent(clip)
    for (const n of notes) { low = Math.min(low, n.pitch); high = Math.max(high, n.pitch) }
    const span = high - low
    let d = ''
    for (const n of notes) {
      if (n.startBeat >= clip.lengthBeats) continue
      const y = span === 0 ? 0.5 : Math.round((0.1 + 0.8 * (high - n.pitch) / span) * 1000) / 1000
      d += `M${n.startBeat} ${y}h${Math.min(n.lengthBeats, clip.lengthBeats - n.startBeat)}`
    }
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', d)
    svg.append(path)
    return svg
  }

  return clipButton
}

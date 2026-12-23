// web/app/ShortcutActions.js
//
// What each global key does on the studio page (web/app/Shortcuts.js reads the keys). Each is the page's own function
// or the press of the button that already does it, so a key and its button never differ.

/** Markers in time order, the order Reaper numbers them in for 1 to 9. */
const markersInOrder = project => [...project.markers].sort((a, b) => a.atBeat - b.atBeat || String(a.id).localeCompare(String(b.id)))

/** The end of the piece: the last clip's end, or the end of the last region past it. */
export function projectEnd (project) {
  const clipEnds = project.clips.map(c => c.startBeat + c.lengthBeats)
  const regionEnds = project.regions.map(r => r.startBeat + r.lengthBeats)
  return Math.max(0, ...clipEnds, ...regionEnds)
}

/** The marker beat before or after `beat`, or the start or the end where there is none, as Reaper's [ and ] go. */
export function markerBeside (project, beat, direction) {
  const beats = markersInOrder(project).map(m => m.atBeat)
  // A hair either side, so a playhead sitting on a marker moves to the next one rather than staying.
  if (direction < 0) return [...beats].reverse().find(b => b < beat - 1e-6) ?? 0
  return beats.find(b => b > beat + 1e-6) ?? projectEnd(project)
}

export function shortcutActions (ctx) {
  const { $, log, document } = ctx
  const running = async () => ctx.runtime.ensureRunning()
  const here = () => ctx.transport.position().beat
  const seek = beat => { try { ctx.transport.seek(beat) } catch (error) { log(error.message, 'error') } }
  const press = id => () => $(id).click()
  const report = promise => { promise.catch(error => log(error.message, 'error')) }

  function setLoopPoint (edge) {
    report(running().then(d => {
      const t = d.project.transport
      const at = here()
      const start = edge === 'start' ? at : t.loopStart
      const end = edge === 'end' ? at : t.loopEnd
      if (!(end > start)) { log(`a loop ${edge} at ${at} would leave the loop with no length: its other end is ${edge === 'start' ? t.loopEnd : t.loopStart}`, 'error'); return }
      ctx.transport.setLoopRange({ start, end })
    }))
  }

  return {
    playStop: () => (ctx.transport.playing() ? $('stop') : $('play')).click(),
    goStart: () => seek(0),
    goEnd: () => report(running().then(d => seek(projectEnd(d.project)))),
    toggleLoop: press('loop'),
    record: press('record'),
    addMarker: () => report(ctx.arrangement.addMarker()),
    addRegion: () => report(ctx.arrangement.addRegion()),
    previousMarker: () => report(running().then(d => seek(markerBeside(d.project, here(), -1)))),
    nextMarker: () => report(running().then(d => seek(markerBeside(d.project, here(), 1)))),
    loopStartHere: () => setLoopPoint('start'),
    loopEndHere: () => setLoopPoint('end'),
    goToMarker: n => report(running().then(d => {
      const marker = markersInOrder(d.project)[n - 1]
      if (!marker) { log(`there is no marker ${n}`, 'error'); return }
      seek(marker.atBeat)
    })),
    zoomIn: () => ctx.arrangement.zoom(1.5),
    zoomOut: () => ctx.arrangement.zoom(1 / 1.5),
    toggleSnap: () => ctx.arrangement.toggleSnap(),
    // Reaper's Ctrl+M shows and hides the mixer: here, the Mixer tab and back to the arrangement.
    showMixer: () => ctx.tabs.select(document.querySelector('[role="tab"][aria-selected="true"]')?.id === 'tab-mixer' ? 'arrangement' : 'mixer'),
    save: press('save'),
    open: press('open'),
    panic: () => ctx.transport.panic(),
    findAction: () => ctx.palette.open()
  }
}

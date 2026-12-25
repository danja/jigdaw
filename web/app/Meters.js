// web/app/Meters.js
//
// Feeds the level meters on the Mixer tab: one per track, buses included, and the master's. One animation frame loop for
// all of them, drawing only the meters that are on the screen.
//
// The levels are measured in the audio thread (src/engine/Metering.js), the meters themselves are src/ui/Meter.js, and what
// they show is src/ui/MeterModel.js; this is only the part that joins them once a frame.
import { MASTER_TRACK } from '../../src/model/ArrangementOps.js'

/** How often the loudness figures change, in milliseconds: slow enough to read. */
const FIGURES_MS = 250

export function createMeters (ctx) {
  const readers = new Map()
  let figuresAt = -Infinity

  const onScreen = meter => meter.element.isConnected && meter.element.getClientRects().length > 0

  function show (id, meter, now) {
    if (!onScreen(meter)) return
    if (!readers.has(id)) readers.set(id, ctx.metering.reader(id))
    const peaks = readers.get(id)()
    // Between two reports there is nothing new, and what is shown stands.
    if (peaks) meter.set(peaks, now)
  }

  /** The master's figures in numbers, under its fader. */
  function showLoudness (now) {
    if (now - figuresAt < FIGURES_MS || !onScreen(ctx.master.loudness)) return
    figuresAt = now
    const { correlation } = ctx.metering.read(MASTER_TRACK, { seconds: 1 })
    ctx.master.loudness.set({ ...ctx.metering.loudness(), correlation })
  }

  function frame (now) {
    // Before the first load there is no engine and nothing to measure; the loop simply waits for one.
    if (ctx.metering) {
      const meters = ctx.rack.meters()
      for (const id of [...readers.keys()]) if (id !== MASTER_TRACK && !meters.has(id)) readers.delete(id)
      for (const [id, meter] of meters) show(id, meter, now)
      show(MASTER_TRACK, ctx.master.meter, now)
      showLoudness(now)
    }
    requestAnimationFrame(frame)
  }

  return { start () { requestAnimationFrame(frame) } }
}

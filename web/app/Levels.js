// web/app/Levels.js
//
// What `levels_read` answers: how loud each track and the master are now, or were in the last seconds. The figures are
// the Mixer's own (src/engine/Metering.js); this adds what they mean, which is whether the piece was playing.
import { MASTER_TRACK } from '../../src/model/ArrangementOps.js'

/** Longer than this for a wait that audio is not advancing, so a stopped clock cannot hold a call until the bridge gives up. */
const GRACE_MS = 3000

export function createLevels (ctx, dispatcher) {
  const settled = ms => new Promise(resolve => setTimeout(resolve, ms))

  return async function read ({ seconds, trackIds }) {
    const { metering, transport, audioContext } = ctx
    const { project } = dispatcher
    const unknown = (trackIds ?? []).filter(id => !project.track(id))
    if (unknown.length > 0) throw new Error(`Unknown track: ${unknown.join(', ')}`)
    if (audioContext.state !== 'running') throw new Error('Audio has not started in the studio, so there is nothing to measure. A person has to click in the page first')
    if (!metering.ready) throw new Error('The meters are not running')

    // Started a moment ago: hear the whole of what was asked for, rather than answer with the first instant of it.
    const deadline = Date.now() + seconds * 1000 + GRACE_MS
    const heard = () => audioContext.currentTime - transport.playingSince()
    while (transport.playing() && heard() < seconds && Date.now() < deadline) {
      await Promise.race([metering.nextReport(), settled(GRACE_MS)])
    }

    const playing = transport.playing()
    const range = { seconds, since: playing ? transport.playingSince() : 0 }
    const silent = new Map(dispatcher.audibility().map(a => [a.trackId, a.silent]))
    const tracks = dispatcher.project.tracks.filter(t => !trackIds || trackIds.includes(t.id))
    return {
      revision: dispatcher.project.revision,
      playing,
      beat: transport.position().beat,
      master: { ...metering.read(MASTER_TRACK, range), loudness: metering.loudness() },
      tracks: tracks.map(t => ({ trackId: t.id, label: t.label, silenced: silent.get(t.id), ...metering.read(t.id, range) }))
    }
  }
}

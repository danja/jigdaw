// web/app/AudioComparison.js
import { baselineVariation, compareLevels, measureStereo } from '../../src/engine/AudioAnalysis.js'
import { Transport } from '../../src/engine/Transport.js'
import { captureRenderSnapshot } from './TrackRender.js'

function channelChanges (project, trackId, gain, changes) {
  if (gain !== undefined && changes !== undefined) throw new Error('Supply gain or changes, not both')
  const edits = changes === undefined ? [{ op: 'setTrackChannel', track: trackId, gain }] : changes
  if (!Array.isArray(edits) || !edits.length) throw new Error('Supply a nonempty array of channel changes')
  for (const edit of edits) {
    if (edit?.op !== 'setTrackChannel' || !project.track(edit.track)) throw new Error('Expected setTrackChannel on an existing track')
    const keys = Object.keys(edit).filter(key => key !== 'op' && key !== 'track')
    if (!keys.length) throw new Error('Missing channel setting')
    for (const key of keys) {
      const value = edit[key]
      if (key === 'gain') {
        if (!Number.isFinite(value) || value < 0 || !Number.isFinite(Math.fround(value))) throw new Error('Expected a non-negative linear gain')
      } else if (key === 'pan') {
        if (!Number.isFinite(value) || Math.abs(value) > 1) throw new Error('Expected pan between -1 and 1')
      } else if (!['muted', 'soloed'].includes(key) || typeof value !== 'boolean') {
        throw new Error('Invalid channel setting: ' + key)
      }
    }
  }
  return edits
}

export function createAudioComparison (ctx, dispatcher) {
  let pending = null
  let previews = null
  let playing = null

  function stop () {
    playing?.stop()
    playing = null
  }

  async function run ({ trackId, fromBeat, toBeat, gain, changes, expectedRevision }, measureOnly) {
    if (pending || ctx.bounce.busy) throw new Error('A render is already running')
    const project = dispatcher.project
    const revision = project.revision
    const align = dispatcher.alignTracks
    const context = ctx.engine.context
    const { sampleRate } = context
    if (expectedRevision !== undefined && expectedRevision !== revision) throw new Error('Stale project revision')
    const track = project.track(trackId)
    if (!track) throw new Error('Unknown track: ' + trackId)
    const edits = measureOnly ? null : channelChanges(project, trackId, gain, changes)
    if (!Number.isFinite(fromBeat) || !Number.isFinite(toBeat) || fromBeat < 0 || toBeat <= fromBeat) {
      throw new Error('Choose a finite, increasing beat range starting at or after zero')
    }
    const timing = Transport.fromProject(project, sampleRate)
    const end = Math.round(timing.secondsAtBeat(toBeat) * sampleRate)
    const frames = end - Math.round(timing.secondsAtBeat(fromBeat) * sampleRate)
    if (!Number.isSafeInteger(end) || end > 600 * sampleRate) throw new Error('Choose an end within the first 600 seconds')
    if (!(frames > 0) || frames > 120 * sampleRate) throw new Error('Choose a passage between one frame and 120 seconds long')
    const controller = new AbortController()
    const { signal } = controller
    pending = controller
    if (!measureOnly) {
      stop()
      previews = null
    }
    function check () {
      signal.throwIfAborted()
      if (dispatcher.project !== project || project.revision !== revision || dispatcher.alignTracks !== align ||
          ctx.engine.context !== context) throw new Error('Project or render settings changed during comparison')
    }
    try {
      const snapshot = await captureRenderSnapshot(dispatcher, signal)
      const audio = {}
      let reference
      let variation
      async function pass (name, comparison) {
        check()
        const { buffer, errors } = await ctx.bounce.render({
          snapshot, comparison, signal, range: { fromBeat, toBeat }, exactRange: true, announce: false
        })
        check()
        if (errors.length) throw new Error(errors.join('; '))
        if (buffer.numberOfChannels !== 4 || buffer.length !== frames || buffer.sampleRate !== sampleRate) {
          throw new Error('Incomplete track or master capture')
        }
        const master = measureStereo(buffer, 0)
        const track = measureStereo(buffer, 2)
        if (name === 'before') {
          reference = Array.from({ length: 4 }, (_, i) => buffer.getChannelData(i))
        }
        if (name === 'repeat') {
          variation = {
            master: baselineVariation(before.master, master, reference, buffer, 0),
            track: baselineVariation(before.track, track, reference, buffer, 2)
          }
          reference = null
        } else if (!measureOnly && !master.nonFinite && !track.nonFinite) {
          const preview = context.createBuffer(2, frames, sampleRate)
          for (let channel = 0; channel < 2; channel++) preview.copyToChannel(buffer.getChannelData(channel), channel)
          audio[name] = preview
        }
        return { track, master }
      }
      if (measureOnly) {
        const levels = await pass('measure', { trackId })
        return { revision, trackId, fromBeat, toBeat, sampleRate, frames, ...levels }
      }
      const before = await pass('before', { trackId })
      const repeat = await pass('repeat', { trackId })
      const after = await pass('after', { trackId, changes: edits })
      check()
      const previewId = audio.before && audio.after && !repeat.track.nonFinite && !repeat.master.nonFinite ? crypto.randomUUID() : null
      if (previewId) previews = { previewId, audio, check }
      return {
        revision, trackId, fromBeat, toBeat, sampleRate, frames, previewId,
        originalGain: track.channel.gain, gain, changes: edits, before, after, variation,
        delta: { track: compareLevels(before.track, after.track), master: compareLevels(before.master, after.master) }
      }
    } finally {
      pending = null
    }
  }

  function audition ({ action, previewId }) {
    if (action === 'cancel') {
      pending?.abort()
      stop()
      previews = null
      return
    }
    if (action === 'stop') return stop()
    if (!['before', 'after'].includes(action)) throw new Error('Choose before, after, stop or cancel')
    if (!previews || previews.previewId !== previewId) throw new Error('Unknown or expired preview')
    previews.check()
    const context = ctx.engine.context
    if (context.state !== 'running') throw new Error('Activate audio in the studio first')
    stop()
    const source = context.createBufferSource()
    source.buffer = previews.audio[action]
    source.connect(context.destination)
    source.onended = () => { if (playing === source) playing = null }
    source.start()
    playing = source
  }

  return { compare: options => run(options, false), measure: options => run(options, true), audition }
}

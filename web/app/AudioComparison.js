// web/app/AudioComparison.js
import { baselineVariation, compareLevels, measureBands, measureLoudness, measureStereo } from '../../src/engine/AudioAnalysis.js'
import { Transport } from '../../src/engine/Transport.js'
import { captureRenderSnapshot } from './TrackRender.js'

/**
 * The most sound one render may keep, in seconds over all the signals together, the master being one. Every sample of them is
 * held until it is measured, and this much is about 180 MB.
 */
const MOST_SIGNAL_SECONDS = 480

/** Let the page draw and answer between two long pieces of arithmetic. */
const breathe = () => new Promise(resolve => setTimeout(resolve, 0))

async function measure (buffer, firstChannel) {
  await breathe()
  const levels = { ...measureStereo(buffer, firstChannel), bands: measureBands(buffer, firstChannel) }
  await breathe()
  const loudness = measureLoudness(buffer, firstChannel)
  // As every other level of a signal holding a sample that is not a number.
  if (levels.nonFinite) for (const name of Object.keys(loudness)) loudness[name] = null
  return { ...levels, loudness }
}

/** What an edit did to a signal, with the change in integrated loudness, which is the one an ear agrees with. */
function change (before, after) {
  const [from, to] = [before, after].map(m => m.loudness.integratedLufs)
  return { ...compareLevels(before, after), integratedLu: from === null || to === null ? null : to - from }
}

/**
 * How far to turn each version of the master down, in dB, to hear both as loud as the quieter one: down and never up, so that
 * matching cannot make one clip. Null where either has no integrated loudness, being silent or shorter than 400 ms.
 */
export function loudnessMatch (before, after) {
  const [from, to] = [before, after].map(m => m.loudness.integratedLufs)
  if (from === null || to === null) return null
  const quieter = Math.min(from, to)
  return { before: quieter - from, after: quieter - to }
}

/** The tracks to measure: the one named by `trackId`, those in `trackIds`, or all of them. */
function chosenTracks (project, trackId, trackIds) {
  if (trackId !== undefined && trackIds !== undefined) throw new Error('Supply trackId or trackIds, not both')
  if (trackIds !== undefined && !(Array.isArray(trackIds) && trackIds.length > 0)) throw new Error('trackIds is a list of at least one track id')
  const ids = trackId !== undefined ? [trackId] : trackIds ? [...new Set(trackIds)] : project.tracks.map(t => t.id)
  const unknown = ids.filter(id => !project.track(id))
  if (unknown.length > 0) throw new Error('Unknown track: ' + unknown.join(', '))
  return ids
}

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

  async function run ({ trackId, trackIds, fromBeat, toBeat, gain, changes, expectedRevision }, measureOnly) {
    if (pending || ctx.bounce.busy) throw new Error('A render is already running')
    const project = dispatcher.project
    const revision = project.revision
    const align = dispatcher.alignTracks
    const context = ctx.engine.context
    const { sampleRate } = context
    if (expectedRevision !== undefined && expectedRevision !== revision) throw new Error('Stale project revision')
    const ids = chosenTracks(project, trackId, trackIds)
    const edits = measureOnly ? null : channelChanges(project, trackId, gain, changes)
    if (!Number.isFinite(fromBeat) || !Number.isFinite(toBeat) || fromBeat < 0 || toBeat <= fromBeat) {
      throw new Error('Choose a finite, increasing beat range starting at or after zero')
    }
    const timing = Transport.fromProject(project, sampleRate)
    const end = Math.round(timing.secondsAtBeat(toBeat) * sampleRate)
    const frames = end - Math.round(timing.secondsAtBeat(fromBeat) * sampleRate)
    if (!Number.isSafeInteger(end) || end > 600 * sampleRate) throw new Error('Choose an end within the first 600 seconds')
    if (!(frames > 0) || frames > 120 * sampleRate) throw new Error('Choose a passage between one frame and 120 seconds long')
    const signals = ids.length + 1
    if (signals * frames > MOST_SIGNAL_SECONDS * sampleRate) {
      throw new Error(`${ids.length} tracks can be measured together over at most ${Math.floor(MOST_SIGNAL_SECONDS / signals)} seconds. Choose a shorter passage or fewer tracks`)
    }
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
        if (buffer.numberOfChannels !== 2 * signals || buffer.length !== frames || buffer.sampleRate !== sampleRate) {
          throw new Error('Incomplete track or master capture')
        }
        const master = await measure(buffer, 0)
        const tracks = []
        for (let i = 0; i < ids.length; i++) tracks.push(await measure(buffer, 2 * (i + 1)))
        check()
        const [track] = tracks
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
        return measureOnly ? { tracks, master } : { track, master }
      }
      if (measureOnly) {
        const { tracks, master } = await pass('measure', { trackIds: ids })
        const measured = { revision, fromBeat, toBeat, sampleRate, frames, master }
        if (trackId !== undefined) return { ...measured, trackId, track: tracks[0] }
        const silenced = new Map(dispatcher.audibility().map(a => [a.trackId, a.silent]))
        return { ...measured, tracks: ids.map((id, i) => ({ trackId: id, label: project.track(id).label, silenced: silenced.get(id), ...tracks[i] })) }
      }
      const before = await pass('before', { trackIds: ids })
      const repeat = await pass('repeat', { trackIds: ids })
      const after = await pass('after', { trackIds: ids, changes: edits })
      check()
      const previewId = audio.before && audio.after && !repeat.track.nonFinite && !repeat.master.nonFinite ? crypto.randomUUID() : null
      const matchGainDb = previewId ? loudnessMatch(before.master, after.master) : null
      if (previewId) previews = { previewId, audio, matchGainDb, check }
      return {
        revision, trackId, fromBeat, toBeat, sampleRate, frames, previewId, matchGainDb,
        originalGain: project.track(trackId).channel.gain, gain, changes: edits, before, after, variation,
        delta: { track: change(before.track, after.track), master: change(before.master, after.master) }
      }
    } finally {
      pending = null
    }
  }

  function audition ({ action, previewId, matchLoudness = false }) {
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
    if (matchLoudness && !previews.matchGainDb) throw new Error('These cannot be matched: one of them is silent or shorter than 400 ms')
    const context = ctx.engine.context
    if (context.state !== 'running') throw new Error('Activate audio in the studio first')
    stop()
    const source = context.createBufferSource()
    source.buffer = previews.audio[action]
    const gainDb = matchLoudness ? previews.matchGainDb[action] : 0
    const level = context.createGain()
    level.gain.value = 10 ** (gainDb / 20)
    source.connect(level)
    level.connect(context.destination)
    source.onended = () => { level.disconnect(); if (playing === source) playing = null }
    source.start()
    playing = source
    return { gainDb }
  }

  return { compare: options => run(options, false), measure: options => run(options, true), audition }
}

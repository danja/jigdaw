// web/app/Stems.js
//
// Each track rendered alone, as it leaves its fader: into a zip of WAVs to mix elsewhere, or into this project as audio clips on
// tracks of their own. Bounce.js does the rendering and keeps two renders from running at once.
import { writeZip } from '../../src/host/Zip.js'
import { captureRenderSnapshot, hasRoutedAudio } from './TrackRender.js'
import { held, peakOf, sha256hex, wavOf, withoutSilentEnd } from './RenderedAudio.js'
import { chooseStems } from './RenderProgress.js'

// 100 dB below full scale. A track that stays under it made no sound.
export const SILENT = 1e-5

/**
 * The changes that put rendered stems into a project in place of the tracks they came from, without changing what is heard.
 *
 * `stems` are `{ track, label, iri, lengthBeats, latencySeconds }`, where `track` is the original. Each gets a track of its own that
 * plays where the original plays, and the original is muted and kept. A send taken after the fader stops with the mute, so the new
 * track has it instead, unless it goes to a track that is itself rendered, whose stem has that sound in it. One taken before the
 * fader is not stopped by a mute, so it stays with the original. The latency is said on the new track, as a freeze says it, so
 * that the stem lines up with what is still played live.
 */
export function stemChanges (project, stems) {
  const rendered = new Set(stems.map(s => s.track.id))
  const firstTrack = Number(project.nextId('track').split('-')[1])
  const firstClip = Number(project.nextId('clip').split('-')[1])
  const made = stems.map((stem, i) => ({ trackId: `track-${firstTrack + i}`, clipId: `clip-${firstClip + i}`, from: stem.track.id, label: `${stem.label} (stem)` }))
  const changes = stems.flatMap(({ track, iri, lengthBeats, latencySeconds }, i) => {
    const { trackId, clipId, label } = made[i]
    return [
      { op: 'addTrack', id: trackId, label, channel: { muted: track.channel.muted }, renderLatencySeconds: latencySeconds },
      ...(track.output == null ? [] : [{ op: 'setTrack', id: trackId, output: track.output }]),
      { op: 'addClip', id: clipId, track: trackId, kind: 'audio', startBeat: 0, lengthBeats, source: iri, offsetSeconds: 0, label: 'Stem' },
      ...project.sends.filter(s => s.from === track.id && s.kind !== 'midi' && s.tap === 'post' && !rendered.has(s.to))
        .map(({ to, level, tap }) => ({ op: 'addSend', from: trackId, to, level, tap })),
      { op: 'setTrackChannel', track: track.id, muted: true }
    ]
  })
  return { changes, made }
}

/**
 * `render` is Bounce.js's. `alone(work)` runs work while no other render may start, and refuses when one is running.
 * `loopRange(project)` is the part of the project the loop marks, when it is on.
 */
export function createStems (ctx, { render, alone, loopRange, baseName, download, showProgress }) {
  const { log } = ctx

  /**
   * The tracks a stem can be made of, in the project's order: `{ id, label, muted, whole }`. `whole` is a track that plays straight to the
   * master. Those are the stems that add up to the mix before the master, since a bus carries what feeds it and a return what is
   * sent to it.
   */
  function stemTracks (d) {
    const { project } = d
    const makesSound = track => hasRoutedAudio(project, track.id) ||
      project.nodes.some(n => n.track === track.id && (d.engineNode(n.id)?.profile?.audioOutputs ?? 0) > 0) ||
      project.clips.some(c => c.track === track.id && c.kind === 'audio')
    return project.tracks.filter(makesSound).map(track => ({
      id: track.id, label: ctx.rack.trackLabel(track, project.tracks.indexOf(track)), muted: track.channel.muted, whole: track.output == null
    }))
  }

  /** The stems made when nobody chooses: those that add up to the mix, so not a track that is muted. */
  const wholeMix = tracks => tracks.filter(t => t.whole && !t.muted)

  function chosenFrom (d, trackIds) {
    const possible = stemTracks(d)
    if (possible.length === 0) throw new Error('no track makes sound, so there are no stems')
    const refused = (trackIds ?? []).find(id => !possible.some(t => t.id === id))
    if (refused !== undefined) throw new Error(d.project.track(refused) ? `${refused} has nothing on it that makes sound` : `no such track: ${refused}`)
    const chosen = trackIds ? possible.filter(t => trackIds.includes(t.id)) : wholeMix(possible)
    if (chosen.length === 0) throw new Error(trackIds ? 'choose at least one track' : 'every track that makes sound is muted, so there are no stems')
    return chosen
  }

  /** Render each of the chosen tracks, giving `each(stem)` the ones with sound in turn. Resolves to the labels of the silent ones. */
  async function renderEach (chosen, options, each) {
    const silent = []
    for (const [index, { id, label }] of chosen.entries()) {
      log(`stem ${index + 1} of ${chosen.length}: ${label}`)
      const { onWaveform } = options
      const result = await render({
        ...options, onlyTrack: id, directTrack: true, announce: false,
        ...(onWaveform ? { onWaveform: (peaks, ratio, drawn = ratio) => onWaveform(peaks, (index + ratio) / chosen.length, drawn) } : {})
      })
      if (result.errors.length) throw new Error(`${label}: ${result.errors.join('. ')}`)
      if (peakOf(result.buffer) < SILENT) { log(`${label} made no sound, so it is left out`); silent.push(label); continue }
      await each({ id, label, ...result })
    }
    if (silent.length === chosen.length) throw new Error('no track made any sound, so there are no stems')
    return silent
  }

  const megabytes = bytes => `${(bytes / 1048576).toFixed(1)} MB`

  /**
   * Tracks as they leave their faders, one WAV each in a zip, with the master not applied, so they can be mixed again elsewhere.
   * They start together and line up as they do in the mix. `trackIds` chooses them; without it they are the ones that add up to the
   * mix. A track that is silent is left out, and named in `silent`.
   */
  const exportStems = ({ expectedRevision, trackIds } = {}) => alone(async () => {
    const d = await ctx.runtime.ensureRunning()
    if (expectedRevision !== undefined && expectedRevision !== d.project.revision) throw new Error('Stale project revision')
    const range = loopRange(d.project)
    const chosen = chosenFrom(d, trackIds)
    const snapshot = await captureRenderSnapshot(d)
    const entries = []
    const silent = await renderEach(chosen, { besideMix: true, range, snapshot }, ({ label, buffer, trackLatencySeconds, mixLatencySeconds }) => {
      entries.push({
        name: `${String(entries.length + 1).padStart(2, '0')}-${label.replace(/[^\w.-]+/g, '-')}.wav`,
        // Taken at the fader, before the delay that lines the tracks up, so it is given that delay here.
        bytes: wavOf(held(buffer, Math.round((mixLatencySeconds - trackLatencySeconds) * buffer.sampleRate)))
      })
    })
    const zip = writeZip(entries)
    const name = `${baseName()}-stems.zip`
    download(zip, name, 'application/zip')
    log(`exported ${name}, ${entries.length} stem${entries.length === 1 ? '' : 's'}, ${megabytes(zip.byteLength)}`, 'ok')
    return { name, entries: entries.map(e => e.name), ...(silent.length ? { silent } : {}), revision: snapshot.revision }
  })

  /**
   * The same stems as audio clips in this project, as one undo step (`stemChanges`). They cover the whole arrangement whatever the loop is,
   * since the originals are muted for all of it. `through` is the dispatcher to edit with and `by` the agent's name, as for
   * a track render. Resolves to null when the person cancels.
   */
  const stemsToClips = ({ expectedRevision, trackIds, through = ctx.dispatcher, by = null } = {}) => alone(async () => {
    await ctx.runtime.ensureRunning()
    const { project } = through
    const { revision } = project
    if (expectedRevision !== undefined && expectedRevision !== revision) throw new Error('Stale project revision')
    // A stem is the whole of what a track plays, so with a solo on the stems would be more than what is heard.
    if (project.tracks.some(t => t.channel.soloed)) throw new Error('Turn Solo off first. Stems are made of what is heard without it.')
    const chosen = chosenFrom(through, trackIds)
    const claimed = through.claimRefusal(chosen.map(t => t.id))
    if (claimed) throw new Error(claimed)
    const controller = new AbortController()
    const { signal } = controller
    const progress = showProgress(ctx.document, `${chosen.length} track${chosen.length === 1 ? '' : 's'}`, 'Stems to audio clips', { cancel: () => controller.abort(), by })
    try {
      const snapshot = await captureRenderSnapshot(through, signal)
      const timing = through.transport()
      const files = []
      const silent = await renderEach(chosen, { snapshot, includeLoop: false, signal, onWaveform: progress.update }, async ({ id, label, buffer, trackLatencySeconds }) => {
        const sound = withoutSilentEnd(buffer)
        // Float, since it goes through the master again and may be above full scale until then.
        const bytes = wavOf(sound, { float: true })
        files.push({
          bytes, iri: ctx.media.iriFor(await sha256hex(bytes), 'wav'),
          track: project.track(id), label, lengthBeats: timing.beatAtSeconds(sound.length / sound.sampleRate), latencySeconds: trackLatencySeconds
        })
      })
      signal.throwIfAborted()
      if (ctx.dispatcher.project !== project || project.revision !== revision) throw new Error('The project changed while the stems were made. Make them again to use the new version.')
      for (const { iri, bytes } of files) ctx.media.put(iri, bytes, 'audio/wav')
      const { changes, made } = stemChanges(project, files)
      const done = await through.grouped(d => d.apply(changes), { label: 'Stems to audio clips' })
      if (!done.ok) throw new Error(done.message)
      for (const { trackId, from } of made) {
        const order = project.orderedTracks.map(t => t.id)
        project.moveTrack(trackId, order.indexOf(from) + 1 - order.indexOf(trackId))
        const { folder } = project.trackLayout(from)
        if (folder) project.setTrackLayout(trackId, { folder })
      }
      const message = `Added ${made.length} stem${made.length === 1 ? '' : 's'}, ${megabytes(files.reduce((sum, f) => sum + f.bytes.byteLength, 0))}, each below its original, which is muted.` +
        (silent.length ? ` Left out for making no sound: ${silent.join(', ')}.` : '')
      progress.finish(message)
      log(by === null ? message : `${by}: ${message}`, 'ok')
      return { stems: made, ...(silent.length ? { silent } : {}) }
    } catch (error) {
      if (signal.aborted) {
        progress.finish('Render cancelled.')
        return null
      }
      progress.finish(`Render failed. ${error.message}`)
      throw error
    }
  })

  /** The Stems button: which tracks, with the ones that add up to the mix chosen, and whether they go to a file or into the project. */
  async function chooseStemsExport () {
    const d = await ctx.runtime.ensureRunning()
    const tracks = stemTracks(d)
    if (tracks.length === 0) throw new Error('no track makes sound, so there are no stems')
    const whole = wholeMix(tracks)
    const choice = await chooseStems(ctx.document, tracks.map(t => ({ ...t, chosen: whole.includes(t) })))
    if (choice) return choice.into === 'project' ? stemsToClips({ trackIds: choice.trackIds }) : exportStems({ trackIds: choice.trackIds })
  }

  return { exportStems, stemsToClips, chooseStemsExport, stemTracks }
}

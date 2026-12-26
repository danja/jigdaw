// web/app/Bounce.js
//
// Rendering the project to audio inside the page (src/engine/Bounce.js), and what that is used for:
// Export WAV and track rendering. The render is an offline engine of its own, so playing is not disturbed
// and a long project takes less time than it lasts.
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { patientFetch } from '../../src/host/PatientFetch.js'
import { parseText } from '../../src/rdf/parse.js'
import { bounce, bounceSeconds } from '../../src/engine/Bounce.js'
import { openRenderFrame } from '../../src/engine/RenderFrame.js'
import { EXPORT_FORMAT, exportFormat } from '../../src/engine/ExportFormat.js'
import { Transport } from '../../src/engine/Transport.js'
import { barsOf } from '../../src/model/Bars.js'
import { barBeat } from '../../src/ui/ClipText.js'
import { captureRenderSnapshot, captureTrack, checkTrackReplacement, consolidateChanges, hasRoutedAudio, restoreTrack } from './TrackRender.js'
import { MEDIA_TYPES, between, channelsOf, fileOf, sha256hex, wavOf } from './RenderedAudio.js'
import { chooseRenderRange, openRenderProgress } from './RenderProgress.js'
import { createStems } from './Stems.js'
import { createBatch } from './Batch.js'

// How long reverbs and delays are given to ring out past the end of what is rendered, unless an export asks for something else.
const TAIL_SECONDS = EXPORT_FORMAT.tailSeconds

/** Each way to render a track into the project, and what it is called in the progress panel and the undo history. */
export const RENDERS = Object.freeze({
  adjacent: 'Render to audio', replace: 'Render in place', freeze: 'Freeze track', unfreeze: 'Unfreeze track', consolidate: 'Consolidate range'
})

export function createBounce (ctx, { download = defaultDownload, bounceFn = bounce, showProgress = openRenderProgress } = {}) {
  const { log } = ctx
  let busy = false
  let stemming = false
  let editing = false
  // What the person chose last goes with the session and is offered again (src/model/EditorState.js).
  const lastChoices = () => ctx.dispatcher.project.editor.exports
  const keepChoices = choices => ctx.dispatcher.project.editor.setExports(choices)

  /** The loop, when it is on, as the part of the project to render; otherwise null for the whole of it. */
  function loopRange (project, { requireEnabled = true } = {}) {
    const t = project.transport
    return (t.loopEnabled || !requireEnabled) && t.loopEnd > t.loopStart ? { fromBeat: t.loopStart, toBeat: t.loopEnd } : null
  }

  /**
   * Render the mix, or one track, as an AudioBuffer plus how long it is. `range` is `{ fromBeat, toBeat }`: the
   * render still starts at beat zero, so everything is in the state it would be in playing, and what comes
   * before `fromBeat` is dropped from the result, with a tail after `toBeat` kept. `untilBeat` is for a render to be cut up afterwards: it
   * lasts to there and, with `whole`, at least as long as the whole project does, which is then its `projectSeconds`.
   */
  async function render ({ comparison = null, onlyTrack = null, announce = true, range = null, directTrack = false, besideMix = false, preFader = false, onWaveform = null, snapshot = null, exactRange = false, includeLoop = true, tailSeconds = TAIL_SECONDS, untilBeat = null, whole = true, signal } = {}) {
    if (busy) throw new Error('a render is already running')
    busy = true
    try {
      const d = await ctx.runtime.ensureRunning()
      signal?.throwIfAborted()
      const validator = await ctx.runtime.shapeValidator()
      signal?.throwIfAborted()
      const captured = snapshot ?? await captureRenderSnapshot(d, signal)
      const sampleRate = ctx.engine.context.sampleRate
      const timing = Transport.fromProject(captured, sampleRate)
      const arrangement = { transport: captured.transport, arrangementClips: captured.clips.filter(c => c.scene === undefined) }
      const projectSeconds = whole ? bounceSeconds(arrangement, timing, { tailSeconds, includeLoop }) : 0
      const seconds = range ? timing.secondsAtBeat(range.toBeat) + (exactRange ? 0 : tailSeconds)
        : untilBeat === null ? projectSeconds : Math.max(projectSeconds, timing.secondsAtBeat(untilBeat))
      const captureRange = range && exactRange ? {
        start: Math.round(timing.secondsAtBeat(range.fromBeat) * sampleRate),
        end: Math.round(timing.secondsAtBeat(range.toBeat) * sampleRate)
      } : null
      if (captureRange && captureRange.end <= captureRange.start) throw new Error('The render range is shorter than one audio sample.')
      let said = -1
      if (announce) log(`rendering ${seconds.toFixed(1)} seconds`)
      const result = await bounceFn({
        snapshot: captured,
        makeLoader: () => new PluginLoader({
          directory: ctx.browser?.directory, parse: parseText, validator, capabilities: ctx.hostCapabilities,
          fetch: patientFetch({
            silenceMs: ctx.hostConfig.pluginSilenceMs,
            fetch: (input, init) => fetch(input, signal ? { ...init, signal: AbortSignal.any([signal, init.signal]) } : init)
          })
        }),
        foreign: d.foreignSupport ?? null,
        // What the page is playing without, a render does without too, and says so.
        missing: new Map(d.missing().map(m => [m.nodeId,
          `${m.label ?? m.plugin} is not loaded, so this is not the whole sound. Load it again or remove it. ${m.why}`])),
        fetchBytes: iri => ctx.media.fetchBytes(iri, { signal }),
        signal,
        hostConfig: ctx.hostConfig,
        seconds,
        sampleRate,
        comparison,
        onlyTrack,
        directTrack,
        besideMix,
        preFader,
        captureModuleUrl: preFader || comparison ? new URL('src/engine/capture-processor.js', ctx.document.baseURI).href : undefined,
        openFrame: () => openRenderFrame(ctx.document),
        brakeModuleUrl: new URL('src/engine/render-brake-processor.js', ctx.document.baseURI).href,
        echoModuleUrl: new URL('src/engine/render-echo-processor.js', ctx.document.baseURI).href,
        captureRange,
        onWaveform,
        audition: !comparison && ctx.engine.inputTrackIds().length === 0,
        alignTracks: d.alignTracks ?? true,
        onProgress: ratio => {
          const percent = Math.floor(ratio * 10) * 10
          if (announce && percent !== said && percent > 0) { said = percent; log(`rendering ${percent}%`) }
        }
      })
      signal?.throwIfAborted()
      for (const error of result.errors) log(`render: ${error}`, 'error')
      if (!range) return { ...result, projectSeconds }
      const start = timing.secondsAtBeat(range.fromBeat)
      const end = exactRange ? timing.secondsAtBeat(range.toBeat) : result.seconds
      if (comparison) return { ...result, seconds: end - start }
      return { ...result, buffer: between(result.buffer, start, end), seconds: end - start }
    } finally {
      busy = false
    }
  }

  /** The time that the razor area covers, or null while there is none. */
  function razorRange () {
    const area = ctx.arrangement.razorArea()
    return area && { fromBeat: area.fromBeat, toBeat: area.toBeat }
  }

  const baseName = () => (ctx.dispatcher.project.label ?? 'jiggy').replace(/[^\w.-]+/g, '-')

  /** Regions are numbered by timeline position, as they are above the ruler. */
  function namedRegions (project) {
    return [...project.regions]
      .sort((a, b) => a.startBeat - b.startBeat || a.id.localeCompare(b.id))
      .map((region, index) => ({ ...region, name: region.label || `Region ${index + 1}` }))
  }

  /** Export the mix from beat zero by default, or keep an exact range. `format` is any of the options in src/engine/ExportFormat.js. */
  async function exportWav ({ scope = 'project', regionId, expectedRevision, by = null, format: asked = {} } = {}) {
    if (busy || stemming || editing) throw new Error('a render is already running')
    if (!['project', 'loop', 'region', 'area'].includes(scope)) throw new Error('Choose the whole project, time selection, a region, or the razor area.')
    const format = exportFormat(asked)
    if (scope !== 'project' && asked.tailSeconds !== undefined) throw new Error('A tail is for the whole project: a time selection or region ends where it ends.')
    editing = true
    let progress
    const controller = new AbortController()
    const { signal } = controller
    try {
      await ctx.runtime.ensureRunning()
      const project = ctx.dispatcher.project
      const revision = project.revision
      if (expectedRevision !== undefined && expectedRevision !== revision) throw new Error('Stale project revision')
      let range = null
      let label = 'Whole project'
      let suffix = ''
      if (scope === 'loop') {
        range = loopRange(project, { requireEnabled: false })
        if (!range) throw new Error('Set a time selection to render it.')
        label = 'Time selection'
        suffix = '-loop'
      } else if (scope === 'area') {
        range = razorRange()
        if (!range) throw new Error('There is no razor area.')
        label = 'Razor area'
        suffix = '-area'
      } else if (scope === 'region') {
        const region = namedRegions(project).find(r => r.id === regionId)
        if (!region) throw new Error('That region is no longer available.')
        range = { fromBeat: region.startBeat, toBeat: region.startBeat + region.lengthBeats }
        label = region.name
        const filename = label.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '')
        suffix = `-${filename || 'region'}`
      }
      const name = `${baseName()}${suffix}.${format.fileType}`
      progress = showProgress(ctx.document, label, `Render ${format.fileType.toUpperCase()}`, {
        cancel: () => controller.abort(), by
      })
      const { buffer: rendered, errors } = await render({
        range, exactRange: Boolean(range), includeLoop: false, tailSeconds: format.tailSeconds, announce: false, onWaveform: progress.update, signal
      })
      if (ctx.dispatcher.project !== project || project.revision !== revision) throw new Error('The project changed during mix export')
      if (errors.length) throw new Error(errors.join('. '))
      const { buffer, bytes, levels, gainDb, shortByDb } = await fileOf(rendered, format, { signal })
      download(bytes, name, MEDIA_TYPES[format.fileType])
      const { integratedLufs, truePeakDbTP } = levels.loudness
      const message = [
        `Exported ${name}`, `${(buffer.length / buffer.sampleRate).toFixed(1)} seconds`, `${(bytes.byteLength / 1048576).toFixed(1)} MB`,
        // Left out for what has none: silence, and a mix shorter than 400 ms.
        ...(integratedLufs === null ? [] : [`${integratedLufs.toFixed(1)} LUFS`]),
        ...(truePeakDbTP === null ? [] : [`true peak ${truePeakDbTP.toFixed(1)} dBTP`]),
        ...(gainDb === 0 ? [] : [`${gainDb > 0 ? 'raised' : 'lowered'} by ${Math.abs(gainDb).toFixed(1)} dB`])
      ].join(', ') + (shortByDb > 0.05 ? `. That is ${shortByDb.toFixed(1)} dB quieter than asked for, to keep the peak under ${format.ceilingDbTP} dBTP` : '') +
        (format.bitDepth !== 32 && levels.peakDbFS > 0 ? '. It is over full scale, so the loudest peaks are cut off' : '')
      progress.finish(message, buffer)
      log(message, 'ok')
      return { bytes, name, revision, frames: buffer.length, sampleRate: buffer.sampleRate, fileType: format.fileType, bitDepth: format.bitDepth, channels: buffer.numberOfChannels, gainDb, shortByDb, levels }
    } catch (error) {
      if (signal.aborted) {
        progress.finish('Render cancelled.')
        return
      }
      progress?.finish(`Render failed. ${error.message}`)
      throw error
    } finally {
      editing = false
    }
  }

  /** The file button's choice: what to export and, with `withFormat`, how to write it. `regionId` is what a region's own menu starts with. No picker is shown when there is nothing to choose. */
  async function chooseWavExport ({ withFormat = false, regionId = null } = {}) {
    if (busy || stemming || editing) throw new Error('a render is already running')
    await ctx.runtime.ensureRunning()
    const project = ctx.dispatcher.project
    const canLoop = Boolean(loopRange(project, { requireEnabled: false }))
    const canArea = razorRange() !== null
    const bars = barsOf(project.transport)
    const regions = namedRegions(project).map(r => ({
      id: r.id,
      label: `${r.name} · ${barBeat(r.startBeat, bars)} to ${barBeat(r.startBeat + r.lengthBeats, bars)}`
    }))
    const format = withFormat ? { ...lastChoices(), projectRate: ctx.engine.context.sampleRate } : null
    const choice = canLoop || canArea || regions.length || format ? await chooseRenderRange(ctx.document, { canLoop, canArea, regions, regionId, format }) : { scope: 'project' }
    if (!choice) return
    if (choice.format) keepChoices(choice.format)
    return exportWav(choice)
  }

  /** Run `work`, which renders several times, with no other render let in between. */
  async function alone (work) {
    if (stemming || busy || editing) throw new Error('a render is already running')
    stemming = true
    try { return await work() } finally { stemming = false }
  }
  const { stemTracks, ...stems } = createStems(ctx, { render, alone, loopRange, baseName, download, showProgress, lastChoices, keepChoices })
  const batch = createBatch(ctx, {
    render, alone, loopRange, namedRegions, stemTracks, baseName, download, showProgress, lastChoices, keepChoices
  })

  /**
   * Render a track into the project, or restore a frozen one, for the buttons and for an agent. A failure is shown to the person,
   * logged and thrown; null is the person's Cancel. `through` is the dispatcher to edit with, which signs an agent's
   * work, and `by` the agent's name, which keeps the progress out of the person's way.
   */
  async function renderTrackAs (trackId, mode, { through = ctx.dispatcher, by = null, expectedRevision } = {}) {
    const project = through?.project
    const track = project?.track(trackId)
    const refusal = !track ? 'The track is no longer available.'
      : busy || stemming || editing ? 'A render is already running.'
        : expectedRevision !== undefined && expectedRevision !== project.revision ? 'Stale project revision' : through.claimRefusal([trackId])
    if (refusal) {
      log(refusal, 'error')
      throw new Error(refusal)
    }
    if (mode === 'unfreeze') return unfreeze(track, through, by)

    const label = ctx.rack.trackLabel(track, project.tracks.indexOf(track))
    editing = true
    const action = RENDERS[mode]
    const controller = new AbortController()
    const { signal } = controller
    const progress = showProgress(ctx.document, label, action, { cancel: () => controller.abort(), by })
    const revision = project.revision
    const timing = ctx.dispatcher.transport()
    try {
      if (track.freezeState && mode !== 'adjacent') throw new Error('Unfreeze this track first.')
      let snapshot
      const clips = project.clips.filter(c => c.track === trackId)
      const renderedClip = project.nextId('clip')
      let archive
      let range
      let replacement = []
      const sameTrack = mode === 'freeze' || mode === 'replace'
      if (sameTrack) {
        checkTrackReplacement(project, trackId)
        if (mode === 'replace' && clips.some(c => c.locked || c.scene !== undefined)) {
          throw new Error('Render in place requires unlocked arrangement clips. Move launcher clips first.')
        }
        snapshot = await captureRenderSnapshot(through, signal)
        archive = captureTrack(snapshot, trackId, renderedClip)
        replacement = [
          ...archive.nodes.map(n => ({ op: 'removeNode', id: n.id })),
          ...clips.flatMap(c => mode === 'replace' ? [{ op: 'removeClip', id: c.id }] :
            c.muted ? [] : [{ op: 'setClip', id: c.id, muted: true }])
        ]
      } else if (mode === 'consolidate') {
        range = loopRange(project)
        if (!range) throw new Error('Set and enable a loop range to consolidate.')
        const inside = clips.filter(c => c.kind === 'audio' && c.startBeat < range.toBeat && c.startBeat + c.lengthBeats > range.fromBeat)
        if (!inside.some(c => !c.muted)) throw new Error('The range contains no unmuted audio clips.')
        const heard = inside.filter(c => !c.muted)
        replacement = consolidateChanges(project, heard, range, timing)
        snapshot = {
          ...project.snapshot(), tracks: [{ ...track, channel: { gain: 1, pan: 0, soloed: false, muted: false }, audioInput: null, midiInput: null, output: null }],
          nodes: [], connections: [], sends: [], envelopes: [], clips: heard, master: { ...project.master, audioInput: null }
        }
      }
      signal.throwIfAborted()
      const { buffer, seconds, errors, trackLatencySeconds } = await render({
        onlyTrack: trackId, directTrack: true, preFader: sameTrack || mode === 'consolidate', announce: false, onWaveform: progress.update,
        snapshot, range, exactRange: Boolean(range), signal
      })
      if (errors.length) throw new Error(errors[0])
      if (sameTrack && !channelsOf(buffer).some(channel => channel.some(sample => Math.abs(sample) >= 1e-5))) {
        throw new Error('The rendered track was silent.')
      }
      const bytes = wavOf(buffer, { float: mode !== 'adjacent' })
      const iri = ctx.media.iriFor(await sha256hex(bytes), 'wav')
      signal.throwIfAborted()
      if (ctx.dispatcher.project !== project || project.revision !== revision) {
        throw new Error('The project changed during rendering. Render the track again to use the new version.')
      }

      if (sameTrack) {
        replacement.push({
          op: 'setTrack', id: trackId,
          routedAudioMuted: Boolean(track.routedAudioMuted) || hasRoutedAudio(project, trackId),
          renderLatencySeconds: trackLatencySeconds,
          ...(mode === 'freeze' ? { freezeState: JSON.stringify(archive) } : {})
        })
      }

      ctx.media.put(iri, bytes, 'audio/wav')
      ctx.media.describe(iri, `${label}, ${action.toLowerCase()}`)
      const adjacent = mode === 'adjacent'
      const id = adjacent ? project.nextId('track') : trackId
      const renderedLabel = `${label} (audio)`
      const startBeat = range?.fromBeat ?? 0
      const lengthBeats = range ? range.toBeat - range.fromBeat : timing.beatAtSeconds(seconds)
      const result = await through.grouped(d => d.apply([
        ...(adjacent ? [{ op: 'addTrack', id, label: renderedLabel, channel: { soloed: track.channel.soloed } }] : []),
        { op: 'addClip', id: renderedClip, track: id, kind: 'audio', startBeat, lengthBeats, source: iri, offsetSeconds: 0, label: action },
        ...replacement,
        ...(adjacent ? [{ op: 'setTrackChannel', track: trackId, muted: true, soloed: false }] : [])
      ]), { label: action })
      if (!result.ok) throw new Error(result.message)
      if (adjacent) {
        const order = project.orderedTracks
        const after = order.findIndex(t => t.id === trackId) + 1
        project.moveTrack(id, after - order.findIndex(t => t.id === id))
        const { folder } = project.trackLayout(trackId)
        if (folder) project.setTrackLayout(id, { folder })
      }
      const message = adjacent ? `Added ${renderedLabel} below ${label} and muted the original.` : `${action} complete for ${label}.`
      progress.finish(message, buffer)
      if (by !== null) log(`${by}: ${message}`, 'ok')
      return { trackId: id, clipId: renderedClip, iri, seconds }
    } catch (error) {
      if (signal.aborted) {
        progress.finish('Render cancelled.')
        return null
      }
      const message = `Render failed. ${error.message}`
      log(message, 'error')
      progress.finish(message)
      throw error
    } finally {
      editing = false
    }
  }

  // The person has been told by the time these end, so there is nothing for a button to catch.
  const renderTrack = (trackId, mode = 'adjacent') => renderTrackAs(trackId, mode).catch(() => null)
  const toggleFreeze = trackId => renderTrack(trackId, ctx.dispatcher.project.track(trackId)?.freezeState ? 'unfreeze' : 'freeze')

  async function unfreeze (track, through, by) {
    if (!track.freezeState) throw new Error('This track is not frozen.')
    editing = true
    const progress = showProgress(ctx.document, ctx.rack.trackLabel(track, ctx.dispatcher.project.tracks.indexOf(track)), RENDERS.unfreeze, { by })
    try {
      await restoreTrack(through, track)
      progress.finish('Restored the original clips and plugins.')
      return { trackId: track.id }
    } catch (error) {
      const message = `Unfreeze failed. ${error.message}`
      log(message, 'error')
      progress.finish(message)
      throw error
    } finally {
      editing = false
    }
  }

  function trackActions (trackId) {
    const project = ctx.dispatcher.project
    const track = project.track(trackId)
    if (!track) return []
    const actions = [{ label: 'Render to audio', run: () => renderTrack(trackId) }]
    if (track.freezeState) return [...actions, { label: 'Unfreeze track', run: () => toggleFreeze(trackId) }]
    const clips = project.clips.filter(c => c.track === trackId)
    const range = loopRange(project)
    if (range && clips.some(c => c.kind === 'audio' && !c.muted &&
        c.startBeat < range.toBeat && c.startBeat + c.lengthBeats > range.fromBeat)) {
      actions.push({ label: 'Consolidate range', run: () => renderTrack(trackId, 'consolidate') })
    }
    try { checkTrackReplacement(project, trackId) } catch { return actions }
    actions.push({ label: 'Freeze track', run: () => toggleFreeze(trackId) })
    if (!clips.some(c => c.locked || c.scene !== undefined)) {
      actions.push({ label: 'Render in place', run: () => renderTrack(trackId, 'replace') })
    }
    return actions
  }

  return { render, exportWav, chooseWavExport, ...stems, ...batch, toggleFreeze, renderTrack, renderTrackAs, trackActions, get busy () { return busy || stemming || editing } }
}

/** Hand bytes to the person as a file, the way a link with a download name does. */
export function defaultDownload (bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

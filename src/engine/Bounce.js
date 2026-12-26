// src/engine/Bounce.js
//
// Render a project to audio in the page, faster than it plays, and without disturbing the one that is.
// A second, offline engine is built from a snapshot of the project: the same plugins loaded into an
// OfflineAudioContext, the same dispatcher, the same Scheduler driving the same notes, audio clips,
// envelopes and transport messages. The only difference is the clock: instead of a timer, the context is
// suspended every tick, the scheduler is told what time it is, and rendering resumes. A browser that cannot suspend a
// render is held back instead (RenderPace.js). Events are located by stream position exactly as they are live, so what comes
// out is what the page plays.
//
// `onlyTrack` renders one track alone (every other track silenced, the master neutral) for a freeze or a stem;
// without it every track plays through the master and the result is the mix. A plugin that cannot load is left out and reported, as opening a
// session does, rather than failing the render.
//
// Foreign (WAM) plugins are loaded where the caller gives the page's own support for them, with what a person has agreed to. The caller supplies the state to restore in the snapshot.
import { Engine } from './Engine.js'
import { Scheduler, clipNotes, clipControllers, clipAudio } from './Scheduler.js'
import { ClipPlayer } from './ClipPlayer.js'
import { createAutomationHost } from './AutomationHost.js'
import { OpDispatcher } from '../ops/OpDispatcher.js'
import { openProject } from '../ops/OpenProject.js'
import { changesFor } from '../model/Project.js'
import { BRAKED_LOOKAHEAD_SECONDS, canSuspend, messagesDelivered, paceByBraking, paceBySuspending } from './RenderPace.js'
import { captureRanges, connectTrackCapture, readTrackCapture } from './TrackCapture.js'
import { startEffectAudition, stopEffectAudition } from '../host/EffectAudition.js'

const QUANTUM = 128

/** A time in seconds as whole render quanta, which is all an offline context can be suspended at. */
const quantised = (seconds, sampleRate) => Math.round((seconds * sampleRate) / QUANTUM) * QUANTUM / sampleRate

/**
 * The times the render is suspended at: every `step` seconds, on a quantum, after the start and before the end.
 * Pure, so the schedule can be tested without a context.
 */
export function suspendTimes (seconds, tickSeconds, sampleRate) {
  const step = Math.max(QUANTUM / sampleRate, quantised(tickSeconds, sampleRate))
  const times = []
  for (let t = step; t < seconds - QUANTUM / sampleRate; t += step) times.push(quantised(t, sampleRate))
  return [...new Set(times)]
}

/**
 * Returns `{ buffer, seconds, errors }`: the rendered AudioBuffer, its length, and what could not be loaded.
 *
 * - `snapshot`: `project.snapshot()`.
 * - `makeLoader()`: a PluginLoader for the offline engine, built as the live one is.
 * - `fetchBytes(iri)`: the bytes of an audio clip's file.
 * - `hostConfig`: `{ schedulerLookaheadMs, schedulerTickMs, maxTrackDelayMs }`, from web/host.json.
 * - `besideMix`: with `directTrack`, run the rest of the mix unheard, so the result can say how late it is (`mixLatencySeconds`).
 * - `missing`: node id -> why its plugin is not there. It is left out of the render and said in `errors`, and not asked for again.
 * - `foreign`: the page's ForeignSupport, or null to load no foreign plugin.
 * - `seconds`: how long to render. `onlyTrack`: a track id, or nothing for the mix.
 * - `preFader`: preserve the track's channel layout before the fader. Requires `captureModuleUrl`.
 *   `captureRange` limits the waveform preview and channel layout check to the frames the caller will keep.
 * - `brakeModuleUrl`: where render-brake-processor.js is, needed only by a browser that cannot suspend a render.
 * - `echoModuleUrl`: where render-echo-processor.js is.
 * - `signal`: cancellation checked while loading and at each tick of the render.
 * - `openFrame()`: opens the place this render runs in, and is closed after it (RenderFrame.js). It gives the two classes to render with.
 */
export async function bounce ({
  snapshot, makeLoader, fetchBytes, hostConfig, seconds, sampleRate = 48000, onlyTrack = null,
  comparison = null, directTrack = false, preFader = false, captureModuleUrl, brakeModuleUrl, echoModuleUrl, captureRange = null, onWaveform = null, signal, audition = true,
  alignTracks = true, besideMix = false, missing = new Map(), foreign = null, openFrame, onProgress = () => {}
}) {
  signal?.throwIfAborted()
  if (!(seconds > 0)) throw new Error('a bounce needs a length above zero')
  for (const key of ['schedulerLookaheadMs', 'schedulerTickMs', 'maxTrackDelayMs']) {
    if (!(hostConfig?.[key] > 0)) throw new Error(`a bounce needs ${key} from the host configuration`)
  }
  if (onlyTrack !== null && !snapshot.tracks.some(t => t.id === onlyTrack)) throw new Error(`no such track: ${onlyTrack}`)

  if (preFader && (!directTrack || onlyTrack === null || !captureModuleUrl)) throw new Error('pre-fader rendering needs a track and a capture module')
  const frames = Math.ceil(seconds * sampleRate / QUANTUM) * QUANTUM
  if (comparison && (directTrack || onlyTrack !== null)) throw new Error('Compare levels on the full mix')
  if (comparison && !(captureRange && captureModuleUrl)) throw new Error('Comparing levels needs a range and a capture module')
  const numberOfChannels = comparison ? 1 : preFader ? 3 : 2
  const { OfflineContext, AudioWorkletNode, importModule, close } = await openFrame()
  try {
    signal?.throwIfAborted()
    if (typeof OfflineContext !== 'function') throw new Error('this browser has no OfflineAudioContext to render with')
    return await renderIn(new OfflineContext({ numberOfChannels, length: frames, sampleRate }), AudioWorkletNode, {
      snapshot, makeLoader, fetchBytes, hostConfig, sampleRate, onlyTrack, comparison, directTrack, preFader, captureModuleUrl, brakeModuleUrl, echoModuleUrl,
      captureRange, onWaveform, signal, audition, alignTracks, besideMix, missing, onProgress, frames,
      foreign: foreign && foreign.within({ importModule, AudioWorkletNode })
    })
  } finally { close() }
}

/** The render itself, in a context made for it. The options are bounce's, checked. */
async function renderIn (context, AudioWorkletNode, {
  snapshot, makeLoader, fetchBytes, hostConfig, sampleRate, onlyTrack, comparison, directTrack, preFader, captureModuleUrl, brakeModuleUrl, echoModuleUrl,
  captureRange, onWaveform, signal, audition, alignTracks, besideMix, missing, foreign, onProgress, frames
}) {
  const output = directTrack || comparison ? context.createGain() : null
  const engine = new Engine({ context, output, loader: makeLoader(), AudioWorkletNode, maxTrackDelaySeconds: hostConfig.maxTrackDelayMs / 1000 })
  const dispatcher = new OpDispatcher({ engine, alignTracks, foreign })

  try {
    return await renderGraph()
  } finally {
    engine.clearLinks()
    for (const { id, node } of engine.nodes()) {
      engine.remove(id)
      // A completed offline context will never use its processor port again.
      // Detach its listener and close it so consecutive renders can release their worklets.
      node.port.onmessage = null
      node.port.close?.()
    }
  }

  async function renderGraph () {
    // OfflineAudioContext has no abort method. Stop pulling real audio and let its
    // outstanding render promise settle without playing or scheduling more worklets.
    function discard () {
      dispatcher.apply([
        ...dispatcher.project.nodes.map(n => ({ op: 'removeNode', id: n.id })),
        ...dispatcher.project.tracks.map(t => ({ op: 'removeTrack', id: t.id }))
      ])
    }
    function checkCancellation () {
      if (!signal?.aborted) return
      discard()
      signal.throwIfAborted()
    }

    // Every bounce makes one pass through the arrangement. The caller chooses what part to keep.
    let opened
    try {
      opened = await openProject(dispatcher, {
        changes: changesFor({ ...snapshot, transport: { ...snapshot.transport, loopEnabled: false } })
      }, { onLoading: () => signal?.throwIfAborted(), missing: id => missing.get(id) ?? null })
    } catch (error) {
      checkCancellation()
      throw error
    }
    checkCancellation()
    if (!opened.ok) throw new Error(`the project could not be opened for rendering: ${opened.errors.join('; ')}`)

    let readComparison
    if (comparison) {
      if (comparison.changes) {
        const edit = dispatcher.apply(comparison.changes)
        if (!edit.ok) throw new Error(edit.message)
      }
      // The master first, then each track.
      const taps = [output, ...comparison.trackIds.map(id => engine.trackTap(id))]
      readComparison = await captureRanges(context, taps, captureRange, captureModuleUrl, AudioWorkletNode)
    } else if (directTrack) {
      // Listen directly to the fader, before output routing and latency alignment.
      // Other strips can still feed its inputs and sidechains.
      const done = dispatcher.apply([
        ...dispatcher.project.tracks.map(t => ({
          op: 'setTrackChannel', track: t.id, soloed: false, muted: t.id === onlyTrack ? false : t.channel.muted
        }))
      ])
      if (!done.ok) throw new Error(done.message)
      const tap = engine.trackTap(onlyTrack, { pre: preFader })
      if (preFader) await connectTrackCapture(context, tap, captureModuleUrl, AudioWorkletNode)
      else tap.connect(context.destination)
      if (besideMix) {
        // Heard by nobody, and run all the same: a plugin that is not processed does not say how late it is.
        const unheard = context.createGain()
        unheard.gain.value = 0
        engine.master.connect(unheard)
        unheard.connect(context.destination)
      }
      checkCancellation()
    } else if (onlyTrack !== null) {
      // Others silenced, this one heard whatever its own mute says: a freeze of a muted track is still its sound.
      // The master is made neutral and its envelopes dropped: the frozen audio goes through the live master again,
      // so what the master does to it must not be baked in as well.
      const edits = [
        ...dispatcher.project.tracks.map(t => ({ op: 'setTrackChannel', track: t.id, muted: t.id !== onlyTrack ? true : false })),
        { op: 'setMaster', gain: 1, pan: 0, muted: false },
        ...dispatcher.project.envelopes.filter(e => e.target.kind === 'masterGain' || e.target.kind === 'masterPan').map(e => ({ op: 'removeEnvelope', id: e.id }))
      ]
      const done = dispatcher.apply(edits)
      if (!done.ok) throw new Error(done.message)
    }

    const clipPlayer = new ClipPlayer({ context, fetchBytes })
    const sources = [...new Set(clipAudio(dispatcher.project).map(c => c.source))]
    await Promise.all(sources.map(iri => clipPlayer.load(iri)))
    checkCancellation()
    const errors = [...opened.errors, ...sources.filter(iri => clipPlayer.failure(iri)).map(iri => `audio ${iri}: ${clipPlayer.failure(iri).message}`)]

    const playAudioClip = (clip, { when, offset, duration, fadeIn, fadeOut, part }) => {
      if (!dispatcher.project.track(clip.track)) return
      const destination = engine.clipInput(clip.track)
      clipPlayer.start({ iri: clip.source, when, offset, duration, destination, fadeIn, fadeOut, part })
    }

    const automation = createAutomationHost({ dispatcher, engine, log: message => errors.push(message) })
    const braked = !canSuspend(context)
    const lookaheadSeconds = Math.max(hostConfig.schedulerLookaheadMs / 1000, braked ? BRAKED_LOOKAHEAD_SECONDS : 0)
    // The tick's own time and not the context's, which goes on moving where the render is not stopped for the tick.
    let now = 0
    const scheduler = new Scheduler({
      now: () => now,
      sampleRate,
      lookahead: lookaheadSeconds,
      notes: () => clipNotes(dispatcher.project),
      controllers: () => clipControllers(dispatcher.project),
      transport: () => dispatcher.transport(),
      send: (nodeId, events) => dispatcher.sendEvents(nodeId, events),
      audio: () => clipAudio(dispatcher.project),
      playAudio: playAudioClip,
      stopAudio: () => clipPlayer.stopAll(),
      automation
    })

    const tick = time => {
      now = time
      dispatcher.sendTransport(Math.round(time * sampleRate), { frame: Math.round(time * sampleRate), playing: true })
      scheduler.tick()
    }
    scheduler.start(0)
    tick(0)
    const preview = onWaveform && waveformPreview(
      context, directTrack ? engine.trackTap(onlyTrack, { pre: preFader }) : engine.master, frames, onWaveform, captureRange
    )
    const auditionSource = startEffectAudition(dispatcher, context, { when: 0, enabled: audition })
    let progressError
    function fail (error) {
      progressError = error
      stopEffectAudition(auditionSource)
      clipPlayer.stopAll()
      discard()
    }

    const onTick = time => {
      signal?.throwIfAborted()
      tick(time)
      if (preview) preview(Math.round(time * sampleRate))
      onProgress(time / (frames / sampleRate))
      signal?.throwIfAborted()
    }
    const tickSeconds = hostConfig.schedulerTickMs / 1000
    if (braked) {
      await paceByBraking(context, {
        tickSeconds, lookaheadSeconds, moduleUrl: brakeModuleUrl, AudioWorkletNode, onTick, onError: fail,
        tempoMoves: snapshot.transport.tempoPoints.length > 1 || (snapshot.envelopes ?? []).some(e => e.target.kind === 'tempo')
      })
      checkCancellation()
    } else paceBySuspending(context, { times: suspendTimes(frames / sampleRate, tickSeconds, sampleRate), onTick, onError: fail })
    await messagesDelivered(context, { moduleUrl: echoModuleUrl, AudioWorkletNode })
    checkCancellation()
    const rendered = await context.startRendering()
    if (progressError) throw progressError
    checkCancellation()
    const buffer = readComparison ? await readComparison() : preFader ? readTrackCapture(rendered, captureRange ?? undefined) : rendered
    const arrivalSeconds = id => dispatcher.trackArrivalFrames(id) / sampleRate
    const trackLatencySeconds = directTrack ? arrivalSeconds(onlyTrack) : 0
    // How late the mix is, which a track taken at its fader is not: what a stem is held back by to line up with the others.
    const mixLatencySeconds = alignTracks ? Math.max(...dispatcher.project.tracks.map(t => arrivalSeconds(t.id))) : trackLatencySeconds
    return { buffer, seconds: frames / sampleRate, errors, trackLatencySeconds, ...(besideMix ? { mixLatencySeconds } : {}) }
  }
}

// Read the samples rendered since the previous suspension, on the message thread.
function waveformPreview (context, tap, total, report, range) {
  const splitter = context.createChannelSplitter(2)
  tap.connect(splitter)
  const analysers = [0, 1].map(channel => {
    const analyser = context.createAnalyser()
    analyser.fftSize = 32768
    splitter.connect(analyser, channel)
    return analyser
  })
  const bins = new Float32Array(400)
  const samples = new Float32Array(analysers[0].fftSize)
  const first = range?.start ?? 0
  const end = range?.end ?? total
  let previous = 0
  return frame => {
    const from = Math.max(first, previous, frame - samples.length)
    const to = Math.min(frame, end)
    if (from < to) {
      for (const analyser of analysers) {
        analyser.getFloatTimeDomainData(samples)
        for (let i = from; i < to; i++) {
          const bin = Math.floor((i - first) * bins.length / (end - first))
          bins[bin] = Math.max(bins[bin], Math.abs(samples[samples.length - frame + i]))
        }
      }
    }
    previous = frame
    report(bins, frame / total, Math.max(0, Math.min(1, (frame - first) / (end - first))))
  }
}

/**
 * How long a render should be, in seconds: the longer of the loop (when it is on), the last clip and four bars,
 * to a whole bar, with a tail for reverbs and delays to ring out.
 */
export function bounceSeconds (project, transport, { tailSeconds = 2, minimumBars = 4, includeLoop = true } = {}) {
  const beatsPerBar = project.transport.beatsPerBar
  const loop = includeLoop && project.transport.loopEnabled ? project.transport.loopEnd : 0
  const lastClip = Math.max(0, ...project.arrangementClips.map(c => c.startBeat + c.lengthBeats))
  const beats = Math.max(loop, lastClip, minimumBars * beatsPerBar)
  return transport.secondsAtBeat(Math.ceil(beats / beatsPerBar) * beatsPerBar) + tailSeconds
}

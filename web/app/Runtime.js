// web/app/Runtime.js
//
// Starting the audio: the context, the engine, the dispatcher, the clip
// player and the agent surface, built once, on the first thing a person does
// that needs sound. Everything built here is put on the page context, where
// every other part of the page reads it.
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { patientFetch } from '../../src/host/PatientFetch.js'
import { parseText } from '../../src/rdf/parse.js'
import { ShapeValidator } from '../../src/validate/ShapeValidator.js'
import { detectCapabilities, compact } from '../../src/host/Capabilities.js'
import { Engine } from '../../src/engine/Engine.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { ClipPlayer } from '../../src/engine/ClipPlayer.js'
import { readHostConfig } from '../../src/host/HostConfig.js'
import { Metering } from '../../src/engine/Metering.js'
import { createLevels } from './Levels.js'
import { createAudioComparison } from './AudioComparison.js'
import { registerTools } from '../../src/mcp/adapter.js'
import { createTools } from '../../src/mcp/tools.js'

export function createRuntime (ctx) {
  const { document, $, log } = ctx

  // The shapes, parsed once. Opening a collection needs them before anything has
  // asked for audio, and ensureRunning needs them after, so neither owns them.
  let shapes = null
  function shapeValidator () {
    shapes ??= fetch(new URL('vocabs/shapes.ttl', document.baseURI))
      .then(response => response.text())
      .then(text => parseText(text, 'urn:jigdaw:shapes'))
      .then(dataset => new ShapeValidator(dataset))
    return shapes
  }

  // The promise, not the result: a second click while the first is still inside
  // context.resume() used to find no dispatcher yet and build a second engine,
  // so the first click's plugin landed somewhere nothing drew.
  let starting = null
  function resumeOnGesture (context) {
    const events = ['pointerdown', 'keydown', 'touchend']
    const resume = () => {
      for (const name of events) document.removeEventListener(name, resume, true)
      context.resume().catch(error => ctx.log(`audio could not start: ${error.message}`, 'error'))
    }
    for (const name of events) document.addEventListener(name, resume, true)
  }
  function ensureRunning () {
    starting ??= start().catch(error => { starting = null; throw error })
    return starting
  }

  async function start () {
    const context = new AudioContext()
    ctx.audioContext = context
    // resume() settles only with user activation, so waiting for it here meant nothing below ran, and no agent tool was
    // offered, until a person had clicked. The engine is built on a suspended context and the first gesture starts it.
    if (navigator.userActivation?.hasBeenActive) await context.resume()
    else resumeOnGesture(context)

    const validator = await shapeValidator()

    // What the moving pictures are drawn from (Visuals.js), so it is built before the engine and handed to it: the engine
    // connects its master through this on the way to the speakers. It reads the mix summed to mono, which is why the
    // meters do not use it (src/engine/Metering.js).
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    analyser.connect(context.destination)
    ctx.analyser = analyser

    // web/host.json. Nothing here has a default.
    const response = await fetch(new URL('host.json', document.baseURI))
    if (!response.ok) throw new Error(`web/host.json could not be read: ${response.status}`)
    ctx.hostConfig = readHostConfig(await response.json())

    const capabilities = detectCapabilities(globalThis)
    ctx.hostCapabilities = capabilities
    // Kept, because a script's `load` is validated through the same loader a person's is, before it runs.
    const pluginFetch = patientFetch({ silenceMs: ctx.hostConfig.pluginSilenceMs })
    ctx.loader = new PluginLoader({ fetch: pluginFetch, directory: ctx.browser?.directory, parse: parseText, validator, capabilities })
    ctx.engine = new Engine({
      context,
      loader: ctx.loader,
      output: analyser,
      maxTrackDelaySeconds: ctx.hostConfig.maxTrackDelayMs / 1000
    })
    // Every track is measured where there is a mixer to show it and an agent to ask; the other pages show the master's level alone.
    // Not waited for, and not fatal: a piece plays without its meters.
    ctx.metering = new Metering({
      context, engine: ctx.engine, mixer: Boolean(ctx.browser), processorUrl: new URL('src/engine/meter-processor.js', document.baseURI).href
    })
    ctx.metering.start().catch(error => log(`the level meters could not start: ${error.message}`, 'error'))
    // Decodes and plays audio clips, from the session's own files first.
    ctx.clipPlayer = new ClipPlayer({ context, fetchBytes: iri => ctx.media.fetchBytes(iri) })

    // Contract section 12. Built here and nowhere else: a host that never
    // constructs one loads no foreign plugins and conforms, so this line is the
    // whole of the decision to support them.
    const { ForeignSupport } = await import('../../src/host/ForeignSupport.js')
    const dispatcher = new OpDispatcher({
      engine: ctx.engine,
      foreign: new ForeignSupport({ validator, fetch: pluginFetch }),
      // The person's own choice, when they have made one, else web/host.json's.
      alignTracks: ctx.align.preferred(ctx.hostConfig.alignTracks)
    })
    ctx.dispatcher = dispatcher
    ctx.align.sync()

    // Track order, colour and lane size are not edits and raise no 'changed', so
    // the editor graph says when to draw again.
    dispatcher.project.editor.subscribe(() => ctx.rack.draw())
    dispatcher.subscribe(event => {
      // What was applied, told to an open editor, whoever applied it: the editor
      // itself, the panel, undo, a session opening or an agent. messaging.md 2.3.
      if (event.type === 'warning') ctx.log(event.message, 'error')
      if (event.type === 'compare') ctx.presetBars?.draw()
      if (event.type === 'parameter') ctx.editors.parameter(event.nodeId, event.symbol, event.value)
      // Kept, gone to or forgotten by anybody, or an edit, after which the piece is no longer as one has it.
      if (event.type === 'versions' || event.type === 'edited') ctx.versions?.draw()
      if (event.type === 'changed') {
        const state = $('state')
        if (state) state.textContent = `rev ${event.revision}, ${dispatcher.project.nodes.length} nodes, ` +
          `${event.compiled.totalLatency} frames latency`
        ctx.rack.draw()
        ctx.micIn?.refresh()
        ctx.history.updateButtons()
        ctx.transport.showTransport()
        ctx.agent?.refreshContext()
      }
    })

    // The agent surface belongs to the studio page, which has a catalogue to offer it.
    // A page that has none (the simple one) offers no tools rather than a surface with nothing behind it.
    if (ctx.browser) {
      const registration = registerTools({
        dispatcher,
        comparison: createAudioComparison(ctx, dispatcher),
        readLevels: createLevels(ctx, dispatcher),
        renderTrack: ({ trackId, mode, ...options }) => ctx.bounce.renderTrackAs(trackId, mode, options),
        listAudio: () => ctx.audioFiles.forAgent(),
        compareVersion: (id, options) => ctx.compare.compareVersion(id, options),
        missingAudio: () => ctx.sessions.missingAudio.list(),
        exportStems: options => ctx.bounce.exportStems(options),
        stemsToClips: options => ctx.bounce.stemsToClips(options),
        exportBatch: options => ctx.bounce.exportBatch(options),
        exportMix: options => ctx.bounce.exportWav(options),
        projectFiles: {
          open: (bytes, options) => ctx.sessions.openBytes(bytes, options),
          save: options => ctx.sessions.saveSession(options)
        },
        catalogue: ctx.browser.catalogue(),
        loadPlugin: (iri, options, d) => d.addPlugin(iri, options),
        openCollection: iri => ctx.browser.loadCollection(iri),
        chains: ctx.chains,
        presets: ctx.presets,
        onPlay: options => ctx.transport.play(options),
        onStop: async () => { ctx.transport.stop() },
        onPanic: async () => { ctx.transport.panic() },
        launcher: ctx.launcher,
        // script_run, built before the reel exists and calling it once it does.
        reel: ctx.script.agentReel()
      })
      ctx.mcpSurface = registration.surface
      ctx.together.attach(registration.surface.shared)
      // Reel runs a script through these same tools, so it is made after them.
      ctx.script.attach({ dispatcher, toolsOn: registration.surface.toolsOn, loader: ctx.loader })
      log(`host offers ${[...capabilities].map(compact).join(', ')}`)
      log(`${registration.count} agent tools via ${registration.bound}`)
    } else if (ctx.script) {
      // The simple page offers no agent surface, but Reel runs a script through the same tools, so they are
      // built for it alone: not registered, not on `jigdaw.mcp`, and with no catalogue to search.
      const toolsOn = d => createTools({ dispatcher: d, loadPlugin: (iri, options) => d.addPlugin(iri, options), reel: ctx.script.agentReel() })
      ctx.script.attach({ dispatcher, toolsOn, loader: ctx.loader })
    }

    ctx.transport.meterLoop()
    ctx.transport.positionLoop()
    ctx.expose()
    return dispatcher
  }

  return { ensureRunning, shapeValidator }
}

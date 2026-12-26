// web/app/Sessions.js
//
// A project is RDF, per docs/project-format.md, and the plugin IRIs in it are
// what make it portable: a session opened on a machine that has never seen these
// plugins carries everything needed to fetch them. That is the premise of the
// whole system applied to its own file format.
//
// A session whose audio clips play files this page holds, whose editor layout
// is not the default, or that carries a script, saves as a zip with editor.ttl,
// scripts.ttl and those files beside session.ttl; anything else is one Turtle
// file. A script in a session is text and is never run by opening it.
import { parseText } from '../../src/rdf/parse.js'
import { writeProject, writeEditor, writeScripts } from '../../src/rdf/ProjectWriter.js'
import { readProject, readEditor, readScripts } from '../../src/rdf/ProjectReader.js'
import { vocabulary } from '../../src/rdf/Vocabulary.js'
import { openProject } from '../../src/ops/OpenProject.js'
import { listPresets, fetchPreset } from '../../src/ui/Presets.js'
import { encodeState } from '../../src/host/StateCodec.js'
import { askConsent } from './Consent.js'
import { createLoadProgress, pluginName } from './LoadProgress.js'
import { createMissingAudio } from './MissingAudio.js'
import { readZip } from '../../src/host/Zip.js'
import { packSession, unpackSession } from '../../src/host/SessionArchive.js'

export function createSessions (ctx) {
  const { document, $, log } = ctx
  const progress = createLoadProgress(document)
  const missingAudio = createMissingAudio(ctx, { show: progress.audio })
  let openPresetByLabel = () => Promise.resolve()
  // The names of the bundled presets once the index has arrived. The start screen offers them, so it is drawn again when they do.
  let listedPresets = []

  /**
   * The open session as a file's worth of bytes: Turtle, or a zip when it holds audio or a layout. What Save
   * downloads and what carrying a piece to the other page keeps, so the two cannot differ. `usedOnly` leaves out the audio no clip plays,
   * which is for an export and never for a save.
   */
  async function pack ({ recorded = true, usedOnly = false, expectedRevision } = {}) {
    const { dispatcher, media } = ctx
    // The model's own node.state is whatever was last restored or never set;
    // a stateful plugin's actual current state only lives in its own running
    // processor. Asked for, live, per node, before writing: contract section
    // 8 is what this is for, and skipping it would silently save whichever
    // asset a session started with rather than whatever a person loaded since.
    // All at once: a plugin with no state never answers, and each such plugin cost its two second timeout
    // in turn, so a piece of seven plugins took fourteen seconds to save instead of two.
    const answers = await Promise.all(dispatcher.project.nodes.map(async node => [node.id, await dispatcher.getNodeState(node.id)]))
    checkRevision(dispatcher, expectedRevision)
    const states = new Map(answers.filter(([, state]) => state !== null).map(([id, state]) => [id, encodeState(state)]))
    // A recovery copy (web/app/Recovery.js) and an agent's save are not edits: what the plugins hold goes into the file alone. Put in the
    // project it moved the revision, and whatever an agent was measuring or exporting at the time was refused.
    if (recorded) for (const [node, state] of states) dispatcher.apply([{ op: 'setNodeState', node, state }])
    const savedAt = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
    // What is in the Script tab goes into the session, as text. Not on the simple page, which has no tab and
    // so leaves whatever the session already holds, carried through unchanged.
    ctx.script?.captureInto(dispatcher.project, savedAt)
    const turtle = writeProject(dispatcher.project, { iri: media.base, created: savedAt, states })
    // All of them, also a take whose clip was deleted: a save loses nothing. An export may leave out what is not used.
    const all = media.ofSession()
    const played = new Set(dispatcher.project.clips.filter(c => c.kind === 'audio').map(c => c.source))
    const carried = usedOnly ? all.filter(iri => played.has(iri)) : all
    const held = [...new Set([...carried, ...media.creditsFor(carried)])]
    const audioIn = iris => iris.filter(iri => !iri.endsWith('.ttl')).length
    const packed = packSession({
      turtle,
      editor: dispatcher.project.hasEditorState ? writeEditor(dispatcher.project, { iri: media.base }) : null,
      scripts: writeScripts(dispatcher.project, { iri: media.base, savedAt }),
      media: held.map(iri => ({ name: iri.slice(media.base.length), bytes: media.get(iri).bytes }))
    })
    return {
      kind: packed.kind,
      bytes: packed.kind === 'turtle' ? new TextEncoder().encode(packed.text) : packed.bytes,
      nodes: dispatcher.project.nodes.length,
      audioFiles: audioIn(held),
      leftOut: audioIn(all) - audioIn(held)
    }
  }

  async function saveSession ({ expectedRevision, fromAgent = false } = {}) {
    const { dispatcher } = ctx
    if (!dispatcher) { log('nothing to save yet', 'error'); return }
    checkRevision(dispatcher, expectedRevision)
    const packed = await pack({ recorded: !fromAgent, expectedRevision })
    const blob = new Blob([packed.bytes], { type: packed.kind === 'turtle' ? 'text/turtle' : 'application/zip' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = packed.kind === 'turtle' ? 'session.ttl' : 'session.zip'
    link.click()
    // Revoked on the next turn: revoking immediately races the download in some
    // browsers and the file arrives empty.
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    if (!fromAgent) ctx.recovery?.saved()
    log(packed.kind === 'turtle'
      ? `saved ${packed.nodes} nodes as Turtle`
      : `saved ${packed.nodes} nodes, ${packed.audioFiles} audio file(s) and the editor layout as a zip`, 'ok')
    // The session still names them, so they can be found later, but this file does not hold them.
    const lost = missingAudio.list()
    if (lost.length > 0) log(`the saved file does not hold ${lost.map(m => m.name).join(', ')}, which could not be found`, 'error')
    return { name: link.download, kind: packed.kind, nodes: packed.nodes, audioFiles: packed.audioFiles }
  }

  function checkRevision (dispatcher, expectedRevision) {
    if (expectedRevision !== undefined && expectedRevision !== dispatcher.project.revision) {
      throw new Error('Stale project revision')
    }
  }

  /** Open a session from its bytes: a zip is a session with its media beside it, anything else is Turtle. */
  async function openBytes (bytes, { expectedRevision, storedOnly = false, by } = {}) {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const { turtle, editor, scripts, media } = unpackSession(await readZip(bytes, { storedOnly }))
      return openSession(turtle, document.baseURI, { files: media, editor, scripts, expectedRevision, by })
    } else {
      return openSession(new TextDecoder().decode(bytes), document.baseURI, { expectedRevision, by })
    }
  }

  /**
   * Replace the current session with one read from Turtle. `base` resolves any
   * relative IRI in it: a saved file carries its own @base, and a bundled preset
   * deliberately does not, so that its plugins are the ones served beside it.
   */
  let opening = false
  async function openSession (...args) {
    if (opening) throw new Error('A project is already opening')
    opening = true
    try { return await loadSession(...args) } finally { opening = false }
  }

  async function loadSession (text, base = document.baseURI, { files = new Map(), editor = null, scripts = null, expectedRevision, by } = {}) {
    const d = await ctx.runtime.ensureRunning()
    const parsed = await parseText(text, base)
    let read
    try { read = readProject(parsed) } catch (error) {
      if (expectedRevision !== undefined) throw error
      log(error.message, 'error')
      return
    }
    checkRevision(d, expectedRevision)
    // The session's own IRI is where its relative media resolve, so what came
    // in the zip beside it is filed under that.
    ctx.media.rebase(read.iri)
    const supplied = [...files.keys()].map(name => new URL(name, ctx.media.base).href)
    for (const [i, bytes] of [...files.values()].entries()) ctx.media.put(supplied[i], bytes)

    // What the last session could not find is not this one's.
    progress.audio(null)
    let opened
    try {
      opened = await openProject(d, read, {
        by,
        onLoading: (iri, index, total) => { log(`GET ${iri}`); progress.loading(iri, index, total) },
        onCleared: () => { ctx.rack.reset(); ctx.editors.closeAll(); ctx.editors.beginOpening(); ctx.arrangement.reset(); ctx.agent?.pieceOpened(by) }
      })
    } catch (error) {
      // A load that throws must not leave "Loading" on the screen for good.
      progress.finished({ loaded: new Set(), total: 0, errors: [error.message] })
      throw error
    } finally {
      ctx.editors.endOpening(d.project.nodes.map(n => n.id))
    }
    for (const message of opened.errors) log(message, 'error')
    progress.finished({ ...opened, ...stillMissing(opened.missing) })
    if (!opened.ok) return opened
    // The history went with the last session, so nothing can ask for its audio again but a paste of what was copied in it.
    const played = d.project.clips.filter(c => c.kind === 'audio').map(c => c.source)
    ctx.media.keepOnly([...supplied, ...played, ...ctx.arrangement.copiedSources()])
    ctx.clipPlayer.keepOnly(played)

    // After the nodes exist: editor metadata naming nothing is dropped. Always
    // replaced, even when the session has none, because ids are reused and the
    // previous session's layout would otherwise land on this one's tracks.
    try {
      let layout = { positions: new Map(), tracks: new Map() }
      if (editor !== null) {
        const graph = await parseText(editor, read.iri)
        // Layout is cosmetic, so a layout that breaks the editor shapes is left out whole rather than half applied.
        const report = await (await ctx.runtime.shapeValidator()).validate(graph)
        if (report.conforms) layout = readEditor(graph, read.iri)
        else log(`editor layout ignored: ${report.violations.map(v => v.message).join(' ')}`, 'error')
      }
      d.project.loadEditor(layout)
    } catch (error) { log(`editor layout ignored: ${error.message}`, 'error') }

    // Scripts are text, and replaced like the editor graph, because ids are reused. An unreadable scripts document
    // never stops a session opening. A script that is there is put in the Script tab and NOT run: a session from
    // somewhere else must not do anything the moment it is opened, and a person presses Run, which checks it first.
    try {
      d.project.scripts.load(scripts === null ? [] : readScripts(await parseText(scripts, read.iri), read.iri))
      const saved = d.project.scripts.firstIn(vocabulary.jig.Reel)
      if (saved) ctx.script?.restore(saved)
    } catch (error) {
      d.project.scripts.clear()
      log(`script ignored: ${error.message}`, 'error')
    }

    // Replaced even when the file has none, as the layout and scripts are: the last session's title is not this one's.
    try { d.project.setInfo(read.info) } catch (error) { d.project.setInfo({ title: null, author: null, notes: null }); log(`project info ignored: ${error.message}`, 'error') }
    // Replaced even when the file says nothing: the last session's setting is not this one's.
    try { d.project.setSettings(read.settings) } catch (error) { d.project.setSettings({ alignTracks: null }); log(`project settings ignored: ${error.message}`, 'error') }
    ctx.align?.fromSession()
    // Not on the simple page or the reel page, which have no Project section.
    ctx.projectInfo?.refresh()

    ctx.transport.showTransport()
    ctx.rack.draw()
    ctx.history.updateButtons()
    ctx.expose()
    log(`opened ${opened.loaded.size} of ${opened.total} nodes`, 'ok')
    // Not waited for: the session is open, and long files take a while to come.
    missingAudio.check()
    return opened
  }


  const nameOf = id => { const n = ctx.dispatcher.project.node(id); return n?.label ?? (n ? pluginName(n.pluginIri) : id) }
  /** What the bar needs to say which plugins are missing and to try them again. */
  const stillMissing = nodeIds => (nodeIds.length > 0 ? { missing: nodeIds.map(nameOf), retry: () => loadAgain(nodeIds) } : {})

  /** Ask about each foreign plugin among those missing, once for each, and give the nodes of those that were agreed to. */
  async function agree (d, missing) {
    const answers = new Map()
    for (const { request } of missing) {
      if (!request || answers.has(request.iri)) continue
      answers.set(request.iri, await askConsent(document, request))
      if (answers.get(request.iri)) d.foreignTrust.consent(request.iri, request.digest)
    }
    return missing.filter(m => m.request && answers.get(m.request.iri)).map(m => m.nodeId)
  }

  /** Try plugins that could not be loaded again, with the same bar as opening a session and the reasons in the log. */
  async function loadAgain (nodeIds) {
    const d = ctx.dispatcher
    const names = new Map(nodeIds.map(id => [id, nameOf(id)]))
    // The button pressed goes when its plugin arrives; the focus then goes to what is still there for that plugin.
    const pressed = document.activeElement
    let result = await d.loadAgain({ nodeIds, onLoading: progress.loading })
    const agreed = result.ok ? await agree(d, result.missing) : []
    if (agreed.length > 0) {
      const more = await d.loadAgain({ nodeIds: agreed, onLoading: progress.loading })
      result = more.ok
        ? {
            ...more,
            loaded: [...result.loaded, ...more.loaded],
            missing: [...result.missing.filter(m => !agreed.includes(m.nodeId)), ...more.missing],
            notSet: [...result.notSet, ...more.notSet]
          }
        : more
    }
    if (!result.ok) {
      log(result.message, 'error')
      progress.finished({ loaded: new Set(), total: nodeIds.length, errors: [result.message] })
      return
    }
    for (const id of result.loaded) log(`loaded ${names.get(id)}`, 'ok')
    const errors = [...result.missing.map(m => `${names.get(m.nodeId)}: ${m.why}`), ...result.notSet]
    for (const message of errors) log(message, 'error')
    progress.finished({ loaded: new Set(result.loaded), total: nodeIds.length, errors, ...stillMissing(result.missing.map(m => m.nodeId)) })
    if (!document.activeElement || document.activeElement === document.body) {
      const stem = pressed?.id?.startsWith('chain-') ? 'chain-' : 'track-of-'
      document.getElementById(`${stem}${nodeIds[0]}`)?.focus()
    }
  }

  /** Wire Save, Open and the presets menu. */
  function mount () {
    $('save').addEventListener('click', () => saveSession().catch(error => log(error.message, 'error')))
    $('open').addEventListener('click', () => $('openfile').click())
    $('openfile').addEventListener('change', async event => {
      const file = event.target.files?.[0]
      if (!file) return
      // Cleared so that opening the same file twice in a row still fires a change.
      event.target.value = ''
      try {
        await openBytes(new Uint8Array(await file.arrayBuffer()))
      } catch (error) { log(error.message, 'error') }
    })

    // Opened by a button rather than on change: choosing from a select must not
    // replace the whole session by itself (WCAG 3.2.2), and a keyboard user moving
    // through the options would otherwise open every one they passed.
    let presets = []
    $('presetbar').addEventListener('submit', event => {
      event.preventDefault()
      openPreset(presets[Number($('preset').value)])
    })
    /** Open one preset, from the menu or from the empty arrangement's own button. */
    function openPreset (preset) {
      log(`opening preset ${preset.label}`)
      return fetchPreset({ fetch: url => fetch(url), url: preset.url })
        .then(text => openSession(text, preset.url))
        .catch(error => log(error.message, 'error'))
    }
    openPresetByLabel = label => {
      const preset = presets.find(p => p.label === label)
      if (!preset) { log(`no preset called ${label}`, 'error'); return Promise.resolve() }
      return openPreset(preset)
    }
    listPresets({
      fetch: url => fetch(url),
      index: new URL('presets/index.json', document.baseURI).href
    }).then(found => {
      presets = found
      listedPresets = found.map(p => p.label)
      $('preset').replaceChildren(...found.map(({ label }, i) => {
        const option = document.createElement('option')
        option.value = String(i)
        option.textContent = label
        return option
      }))
      $('presets').hidden = found.length === 0
      ctx.rack?.draw()
    }).catch(error => log(`presets: ${error.message}`, 'error'))
  }

  return { saveSession, pack, openBytes, openSession, loadAgain, missingAudio, mount, openPreset: label => openPresetByLabel(label), presetNames: () => [...listedPresets] }
}

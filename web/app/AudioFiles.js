// web/app/AudioFiles.js
//
// The Audio files dialog (src/ui/AudioFileList.js) over the open project: a recording whose clip was deleted is still in the project and is saved
// with it, and this is where a person finds it, hears it and puts it back, or exports a copy of the project that leaves such files out.
import { parseText } from '../../src/rdf/parse.js'
import { vocabulary } from '../../src/rdf/Vocabulary.js'
import { createAudioFileList } from '../../src/ui/AudioFileList.js'
import { barBeat } from '../../src/ui/ClipText.js'
import { barsOf } from '../../src/model/Bars.js'
import { CLIP_LABEL_MAX } from '../../src/model/ProjectRules.js'
import { audioName } from './MissingAudio.js'
import { placeAudio } from './AudioImport.js'
import { defaultDownload } from './Bounce.js'

export function createAudioFiles (ctx, { download = defaultDownload } = {}) {
  const { document, log } = ctx
  let list = null
  let playing = null
  let busy = false
  // By IRI. A file is named by what is in it, so neither changes while it is held.
  const lengths = new Map()
  const described = new Map()
  // Why a file no clip plays cannot be played. The clip player says it of the others. Asked again each time the list is opened.
  const problems = new Map()

  const labelOf = track => ctx.rack.trackLabel(track, ctx.dispatcher.project.tracks.indexOf(track))

  /** Every audio file the project holds or names. */
  function files () {
    const { project } = ctx.dispatcher
    const uses = new Map()
    for (const clip of project.clips) if (clip.kind === 'audio') uses.set(clip.source, [...(uses.get(clip.source) ?? []), clip])
    return [...new Set([...ctx.media.ofSession().filter(iri => !iri.endsWith('.ttl')), ...uses.keys()])].map(iri => {
      const clips = uses.get(iri) ?? []
      return {
        iri,
        name: described.get(iri)?.title ?? clips.find(c => c.label)?.label ?? audioName(iri),
        bytes: ctx.media.get(iri)?.bytes.length ?? null,
        seconds: lengths.get(iri),
        added: described.get(iri)?.at ?? null,
        problem: ctx.clipPlayer.failure(iri)?.message ?? problems.get(iri) ?? null,
        clipIds: clips.map(c => c.id),
        clips: clips.length,
        tracks: project.tracks.filter(t => clips.some(c => c.track === t.id)).map(labelOf)
      }
    })
  }

  const target = () => {
    const { selection, dispatcher } = ctx
    return selection.kind === 'track' ? dispatcher.project.track(selection.ids[0]) ?? null : null
  }

  function draw () {
    if (!list) return
    const track = target()
    const at = barBeat(ctx.arrangement.playheadBeat(), barsOf(ctx.dispatcher.project.transport))
    list.draw({ files: files(), playing: playing?.iri ?? null, where: `${track ? `on ${labelOf(track)}` : 'on a new track'} at the playhead, ${at}` })
  }

  /** The decoded audio. That of a file no clip plays is not kept, or looking at the list would hold all of it in memory. */
  async function audioOf ({ iri, clips }) {
    const held = clips > 0 ? await ctx.clipPlayer.load(iri) : ctx.clipPlayer.buffer(iri)
    if (held) return held
    if (clips > 0) throw ctx.clipPlayer.failure(iri)
    return ctx.engine.context.decodeAudioData(await ctx.media.fetchBytes(iri))
  }

  async function readNames () {
    for (const { iri } of files()) {
      for (const about of described.has(iri) ? [] : ctx.media.creditsFor([iri])) {
        try {
          const graph = [...await parseText(new TextDecoder().decode(ctx.media.get(about).bytes), about)]
          const said = term => graph.find(q => q.subject.value === iri && q.predicate.value === term)?.object.value
          const at = said(vocabulary.dcterms.created)
          described.set(iri, { title: said(vocabulary.dcterms.title), at: at === undefined ? null : new Date(at) })
        } catch (error) { log(`${about}: ${error.message}`, 'error') }
      }
    }
  }

  async function readLength (file) {
    const { iri } = file
    if (lengths.has(iri)) return
    try {
      lengths.set(iri, (await audioOf(file)).duration)
      problems.delete(iri)
    } catch (error) {
      problems.set(iri, error.message)
      log(`${file.name}: ${error.message}`, 'error')
    }
  }

  /** Find the lengths and the titles, one file at a time so that one decoded file is held at most, for as long as this list is open. */
  async function read () {
    const mine = list
    // The names first, which take no time, since they are what a person looks for.
    await readNames()
    draw()
    for (const file of files()) {
      if (list !== mine) return
      await readLength(file)
      draw()
    }
  }

  /** The same list for an agent, with every length known or the reason why it is not. */
  async function forAgent () {
    await ctx.runtime.ensureRunning()
    const { base } = ctx.media
    await readNames()
    for (const file of files()) {
      await readLength(file)
      if (ctx.media.base !== base) throw new Error('Another project was opened while the files were read.')
    }
    const all = files()
    const unused = all.filter(f => f.clips === 0)
    return {
      files: [...unused, ...all.filter(f => f.clips > 0)].map(({ iri, name, seconds, bytes, added, problem, clipIds }) => ({
        source: iri, name, ...(problem ? { problem } : { seconds }), bytes, ...(added ? { added: added.toISOString() } : {}), clips: clipIds
      })),
      unused: unused.length
    }
  }

  function stop () {
    const source = playing?.source
    playing = null
    if (!source) return
    source.onended = null
    source.stop()
    source.disconnect()
  }

  /** Hear a file as it is, not through any track. Pressed again, it stops. */
  async function play (file) {
    const again = playing?.iri === file.iri
    stop()
    if (again) { draw(); return }
    const mine = playing = { iri: file.iri, source: null }
    draw()
    try {
      const buffer = await audioOf(file)
      if (playing !== mine) return
      const { context } = ctx.engine
      const source = mine.source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = () => { source.disconnect(); if (playing === mine) { playing = null; draw() } }
      source.start()
    } catch (error) {
      if (playing === mine) playing = null
      list?.say(`${file.name} cannot be played: ${error.message}`)
      draw()
    }
  }

  /** One at a time: a second press while the first is under way would add the file twice. */
  async function alone (work) {
    if (busy) return
    busy = true
    try { list?.say(await work()) } catch (error) { list?.say(error.message); log(error.message, 'error') } finally { busy = false }
    draw()
  }

  const add = file => alone(async () => {
    const track = target()
    const startBeat = ctx.arrangement.playheadBeat()
    const { base } = ctx.media
    const placed = await placeAudio(ctx, {
      iri: file.iri,
      trackId: track?.id ?? null,
      startBeat,
      // A name made of the file's content says nothing on a clip.
      label: file.name === audioName(file.iri) ? null : file.name.slice(0, CLIP_LABEL_MAX),
      check () { if (ctx.media.base !== base) throw new Error('Another project was opened, so nothing was added.') }
    })
    return `Added ${file.name} to ${labelOf(ctx.dispatcher.project.track(placed.trackId))} at ${barBeat(startBeat, barsOf(ctx.dispatcher.project.transport))}. Undo takes it back out.`
  })

  /** Not a save: the project and its recovery copy are as they were. */
  const exportUsed = () => alone(async () => {
    const { kind, bytes, audioFiles, leftOut } = await ctx.sessions.pack({ recorded: false, usedOnly: true })
    const name = kind === 'turtle' ? 'session-used-audio.ttl' : 'session-used-audio.zip'
    download(bytes, name, kind === 'turtle' ? 'text/turtle' : 'application/zip')
    return `Exported ${name} with ${audioFiles} audio file${audioFiles === 1 ? '' : 's'}, without ${leftOut}. This project still has them all.`
  })

  function close () {
    if (!list) return
    const { element } = list
    list = null
    stop()
    if (element.open) element.close()
    element.remove()
  }

  async function open () {
    // Reading a file's length needs the audio context, which waits for a press such as this one.
    await ctx.runtime.ensureRunning()
    if (list) return
    list = createAudioFileList(document, { onPlay: play, onAdd: add, onExport: exportUsed, onClose: close })
    document.body.append(list.element)
    draw()
    list.element.showModal()
    list.element.querySelector('button:not([hidden])').focus()
    await read()
  }

  return { open, close, forAgent }
}

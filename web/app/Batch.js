// web/app/Batch.js
//
// Several files from one press: any of the regions, the time selection and the whole project, of the mix and of any tracks, named by a pattern
// and put in one zip, or in a folder the person chooses. The mix, and each track, is rendered once from the start and cut, so ten regions take no longer than the last one.
import { checkFileFormats, exportFormat } from '../../src/model/ExportOptions.js'
import { FILE_PATTERN, dateName, fileNames } from '../../src/host/FileNames.js'
import { barsOf } from '../../src/model/Bars.js'
import { barBeat } from '../../src/ui/ClipText.js'
import { writeZip } from '../../src/host/Zip.js'
import { captureRenderSnapshot } from './TrackRender.js'
import { MEDIA_TYPES, between, fileOf, held, peakOf } from './RenderedAudio.js'
import { chooseBatch } from './BatchDialog.js'
import { canChooseFolder, choosePlace } from './SavePlace.js'
import { SILENT } from './Stems.js'

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** `render`, `alone` and `loopRange` are as for Stems.js, whose `stemTracks` says which tracks can be rendered. */
export function createBatch (ctx, { render, alone, loopRange, namedRegions, stemTracks, baseName, download, showProgress, lastChoices, keepChoices, today = () => new Date() }) {
  const { log } = ctx

  /** The parts of the project a file can be of: `{ id, name, number, range }`, where a `range` of null is all of it. */
  function possibleParts (project) {
    const loop = loopRange(project, { requireEnabled: false })
    const area = ctx.arrangement.razorArea()
    return [
      { id: 'project', name: 'Whole project', number: '', range: null },
      ...(area ? [{ id: 'area', name: 'Razor area', number: '', range: { fromBeat: area.fromBeat, toBeat: area.toBeat } }] : []),
      ...(loop ? [{ id: 'loop', name: 'Time selection', number: '', range: loop }] : []),
      ...namedRegions(project).map((r, i) => ({ id: r.id, name: r.name, number: String(i + 1), range: { fromBeat: r.startBeat, toBeat: r.startBeat + r.lengthBeats } }))
    ]
  }

  function possibleSources (d) {
    const { tracks } = d.project
    return [{ id: 'mix', label: 'Mix', number: '' }, ...stemTracks(d).map(({ id, label }) => ({ id, label, number: String(tracks.findIndex(t => t.id === id) + 1) }))]
  }

  function pick (possible, ids, what) {
    const refused = ids.find(id => !possible.some(p => p.id === id))
    if (refused !== undefined) throw new Error(`${what}: ${refused}`)
    return possible.filter(p => ids.includes(p.id))
  }

  /** How one file is written: its own options over those for every file, and no level for a track, so that the tracks still add up. */
  function formatOf ({ part, source }, format, own) {
    const where = `${part.name}, ${source.label}`
    if (source.id === 'mix' || own?.normalize === undefined || own.normalize === 'none') {
      try {
        return exportFormat({ ...format, ...own, ...(source.id === 'mix' ? {} : { normalize: 'none' }) })
      } catch (error) { throw new Error(`${where}: ${error.message}`) }
    }
    throw new Error(`${where}: a level is for files of the mix`)
  }

  /** What will be made, in order: each part in turn, and in it each source, with its name and format. Throws for what cannot be. */
  function plan (d, { parts, sources = ['mix'], pattern = FILE_PATTERN, format = {}, fileFormats = [] }) {
    const { project } = d
    const all = possibleParts(project)
    const ofParts = parts ? pick(all, parts, 'no such region') : all.filter(p => p.number)
    if (ofParts.length === 0) throw new Error(parts ? 'Choose at least one part of the project.' : 'There are no regions. Choose the whole project instead, or add a region.')
    const ofSources = pick(possibleSources(d), sources, 'no such track, or nothing on it makes sound')
    if (ofSources.length === 0) throw new Error('Choose the mix or at least one track.')
    checkFileFormats(fileFormats)
    const wanted = ofParts.flatMap(part => ofSources.map(source => ({ part, source })))
    const owner = f => wanted.find(({ part, source }) => part.id === f.part && source.id === f.source)
    const stray = fileFormats.find(f => !owner(f))
    if (stray) throw new Error(`a format for a file that is not made: ${stray.part}, ${stray.source}`)
    const files = wanted.map(file => ({ ...file, format: formatOf(file, format, fileFormats.find(f => owner(f) === file)?.format) }))
    const date = dateName(today())
    const names = fileNames(pattern, files.map(({ part, source, format }) => ({
      project: project.label ?? 'jiggy', region: part.name, regionnumber: part.number, track: source.label, tracknumber: source.number, date, ending: format.fileType
    })))
    return files.map((file, i) => ({ ...file, name: names[i] }))
  }

  /**
   * `parts` are region ids, 'project' and 'loop', and every region when left out. `sources` are track ids and 'mix', and the mix when left out.
   * `format` is as for the mix (src/engine/ExportFormat.js), but its level is only for files of the mix: a track is as it leaves its fader, so
   * that the tracks still add up. `fileFormats` are the files written otherwise, each `{ part, source, format }` with only what is different in its format. A track that is silent in a part gets no file there, and is named in `silent`.
   * `place` is a folder from SavePlace.js, and without one the files are downloaded in a zip. `name` is then the zip or the new folder. Resolves to null when cancelled.
   */
  const exportBatch = ({ expectedRevision, format: asked = {}, by = null, place = null, ...choice } = {}) => alone(async () => {
    const d = await ctx.runtime.ensureRunning()
    const { project } = d
    const { revision } = project
    if (expectedRevision !== undefined && expectedRevision !== revision) throw new Error('Stale project revision')
    const format = exportFormat(asked)
    const files = plan(d, { ...choice, format: asked })
    const whole = files.some(f => f.part.range === null)
    if (!whole && asked.tailSeconds !== undefined) throw new Error('A tail is for the whole project: a time selection or region ends where it ends.')
    const controller = new AbortController()
    const { signal } = controller
    const progress = showProgress(ctx.document, count(files.length, 'file'), 'Export several', { cancel: () => controller.abort(), by })
    try {
      const snapshot = await captureRenderSnapshot(d, signal)
      const timing = d.transport()
      const untilBeat = Math.max(...files.map(f => f.part.range?.toBeat ?? 0))
      const sources = [...new Set(files.map(f => f.source))]
      const written = new Map()
      const silent = []
      for (const [index, source] of sources.entries()) {
        const mix = source.id === 'mix'
        const result = await render({
          snapshot, signal, announce: false, includeLoop: false, untilBeat, whole, tailSeconds: format.tailSeconds,
          onWaveform: (peaks, ratio, drawn = ratio) => progress.update(peaks, (index + ratio) / sources.length, drawn),
          ...(mix ? {} : { onlyTrack: source.id, directTrack: true, besideMix: true })
        })
        if (result.errors.length) throw new Error(`${source.label}: ${result.errors.join('. ')}`)
        // A track is taken at the fader, before the delay that lines the tracks up, so it is given that delay here.
        const sound = mix ? result.buffer : held(result.buffer, Math.round((result.mixLatencySeconds - result.trackLatencySeconds) * result.buffer.sampleRate))
        for (const file of files.filter(f => f.source === source)) {
          signal.throwIfAborted()
          const { range } = file.part
          const part = range ? between(sound, timing.secondsAtBeat(range.fromBeat), timing.secondsAtBeat(range.toBeat)) : between(sound, 0, result.projectSeconds)
          if (part.length === 0) throw new Error(`${file.name} is shorter than one audio sample.`)
          if (!mix && peakOf(part) < SILENT) { silent.push(file.name); continue }
          try {
            written.set(file, await fileOf(part, file.format, { signal }))
          } catch (error) { throw new Error(`${file.name}: ${error.message}`) }
        }
      }
      signal.throwIfAborted()
      if (ctx.dispatcher.project !== project || project.revision !== revision) throw new Error('The project changed while the files were made. Export them again to have the new version.')
      if (written.size === 0) throw new Error('No track made any sound, so there are no files.')
      const made = files.filter(f => written.has(f)).map(f => ({ name: f.name, format: f.format, type: MEDIA_TYPES[f.format.fileType], ...written.get(f) }))
      const base = `${baseName()}-files`
      let name
      if (place) name = await place.saveAll(base, made, signal)
      else {
        name = `${base}.zip`
        download(writeZip(made), name, 'application/zip')
      }
      const megabytes = made.reduce((n, f) => n + f.bytes.byteLength, 0) / 1048576
      const cut = made.filter(f => f.format.bitDepth !== 32 && f.levels.peakDbFS > 0)
      const short = made.filter(f => f.shortByDb > 0.05)
      const message = `Exported ${name}${place ? ` ${place.where}` : ''}, ${count(made.length, 'file')}, ${megabytes.toFixed(1)} MB.` +
        (silent.length ? ` Left out for making no sound: ${silent.join(', ')}.` : '') +
        (short.length ? ` Quieter than asked for, to keep the peak down: ${short.map(f => `${f.name} by ${f.shortByDb.toFixed(1)} dB, to be under ${f.format.ceilingDbTP} dBTP`).join(', ')}.` : '') +
        (cut.length ? ` Over full scale, so the loudest peaks are cut off: ${cut.map(f => f.name).join(', ')}.` : '')
      progress.finish(message)
      log(by === null ? message : `${by}: ${message}`, 'ok')
      return {
        name,
        files: made.map(({ name, format, buffer, levels, gainDb, shortByDb }) => ({
          name, fileType: format.fileType, bitDepth: format.bitDepth, sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels, seconds: buffer.length / buffer.sampleRate, peakDbFS: levels.peakDbFS, integratedLufs: levels.loudness.integratedLufs, truePeakDbTP: levels.loudness.truePeakDbTP, gainDb, shortByDb
        })),
        ...(silent.length ? { silent } : {}),
        revision
      }
    } catch (error) {
      if (signal.aborted) {
        progress.finish('Render cancelled.')
        return null
      }
      progress.finish(`Render failed. ${error.message}`)
      throw error
    }
  })

  /**
   * The Export several button: every region of the mix to start with, or the whole project where there are none. With `ofArea`, from the
   * razor area's own menu, it starts with the area and its tracks.
   */
  async function chooseBatchExport ({ ofArea = false } = {}) {
    const d = await ctx.runtime.ensureRunning()
    const window = ctx.document.defaultView
    const last = lastChoices()
    const parts = possibleParts(d.project)
    const bars = barsOf(d.project.transport)
    const where = range => range ? ` · ${barBeat(range.fromBeat, bars)} to ${barBeat(range.toBeat, bars)}` : ''
    const regions = parts.some(p => p.number)
    const tracks = ofArea ? ctx.arrangement.razorArea().trackIds : ['mix']
    const sources = possibleSources(d)
    // An area on tracks that have nothing of their own to hear is still a stretch of the mix.
    const starts = id => sources.some(s => tracks.includes(s.id)) ? tracks.includes(id) : id === 'mix'
    // Those of files that are not being made this time are kept, and are not the export's business.
    const only = chosen => ({ ...chosen, fileFormats: chosen.fileFormats.filter(f => chosen.parts.includes(f.part) && chosen.sources.includes(f.source)) })
    const choice = await chooseBatch(ctx.document, {
      parts: parts.map(({ id, name, number, range }) => ({ id, label: name + where(range), chosen: ofArea ? id === 'area' : regions ? number !== '' : id === 'project' })),
      sources: sources.map(({ id, label }) => ({ id, label: id === 'mix' ? 'The mix' : label, chosen: starts(id) })),
      format: { ...last, projectRate: ctx.engine.context.sampleRate },
      fileFormats: last.files,
      pattern: last.pattern,
      pickFolder: canChooseFolder(window) ? () => choosePlace(window, { download, startIn: 'music' }) : null,
      toFolder: last.toFolder,
      filesFor: chosen => plan(d, only(chosen)).map(({ part, source, name }) => ({ part: part.id, source: source.id, name }))
    })
    if (!choice) return
    // A browser with no folders to give says nothing of what the person would choose in another.
    keepChoices({ ...choice.format, files: choice.fileFormats, pattern: choice.pattern, ...(canChooseFolder(window) ? { toFolder: choice.place !== null } : {}) })
    return exportBatch(only(choice))
  }

  return { exportBatch, chooseBatchExport }
}

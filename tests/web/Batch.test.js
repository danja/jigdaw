// tests/web/Batch.test.js
//
// Which files Export several makes and what is cut for each. That a cut is what exporting the region gives is checked in a browser by bin/check-export.js.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createBatch } from '../../web/app/Batch.js'
import { chooseBatch } from '../../web/app/BatchDialog.js'
import { EXPORT_FORMAT } from '../../src/engine/ExportFormat.js'
import { Project } from '../../src/model/Project.js'
import { readFlac } from '../../src/testing/FlacReader.js'
import { Transport } from '../../src/engine/Transport.js'
import { readZip } from '../../src/host/Zip.js'
import { decodeWav } from '../../src/host/Wav.js'

const RATE = 1000
// Two beats to the second. A sample says where it is.
const ramp = (seconds, level = 1) => {
  const data = Float32Array.from({ length: seconds * RATE }, (_, i) => level * i / 100000)
  return { sampleRate: RATE, numberOfChannels: 2, length: data.length, getChannelData: () => data }
}

function setup ({ area = null, renderFor = () => ramp(20), errors = [], during = () => {} } = {}) {
  const project = new Project()
  project.apply([
    { op: 'addTrack', id: 'a', label: 'Bass' }, { op: 'addTrack', id: 'b', label: 'Pad' },
    { op: 'addRegion', id: 'late', startBeat: 8, lengthBeats: 4, label: 'Chorus' }, { op: 'addRegion', id: 'early', startBeat: 2, lengthBeats: 4, label: 'Verse' }
  ])
  project.label = 'My song'
  const calls = []
  const downloads = []
  const finished = []
  let cancel
  const dispatcher = { project, transport: () => Transport.fromProject(project, RATE), getNodeState: async () => null }
  const batch = createBatch({ log () {}, dispatcher, document: {}, arrangement: { razorArea: () => area }, runtime: { ensureRunning: async () => dispatcher } }, {
    render: async options => {
      calls.push(options)
      during(project, cancel)
      return { buffer: renderFor(options.onlyTrack ?? 'mix'), errors, projectSeconds: 15, trackLatencySeconds: 0.01, mixLatencySeconds: 0.03 }
    },
    alone: work => work(), loopRange: () => ({ fromBeat: 0, toBeat: 1 }),
    namedRegions: p => [...p.regions].sort((x, y) => x.startBeat - y.startBeat).map(r => ({ ...r, name: r.label })),
    stemTracks: () => [{ id: 'a', label: 'Bass' }, { id: 'b', label: 'Pad' }], baseName: () => 'My-song',
    download: (bytes, name) => downloads.push({ bytes, name }), showProgress: (_d, _l, _a, options) => { cancel = options.cancel; return { update () {}, finish: said => finished.push(said) } },
    lastChoices: () => project.editor.exports, keepChoices: c => project.editor.setExports(c)
  })
  const wavs = async () => new Map([...await readZip(downloads[0].bytes)].map(([name, bytes]) => [name, decodeWav(bytes)]))
  return { batch, project, calls, downloads, finished, wavs }
}
const samplesOf = wav => { const out = new Float32Array(wav.frames); wav.mono(0, out); return out }

describe('Export several', () => {
  it('makes a file of every region in the order they come, from one render as long as the last', async () => {
    const { batch, calls, downloads, wavs } = setup()
    const result = await batch.exportBatch({ format: { bitDepth: 32 } })
    expect(result.files.map(f => [f.name, f.seconds])).toEqual([['01-Verse-Mix.wav', 2], ['02-Chorus-Mix.wav', 2]])
    expect(downloads[0].name).toBe('My-song-files.zip')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ untilBeat: 12, whole: false, includeLoop: false })
    const files = await wavs()
    expect(samplesOf(files.get('01-Verse-Mix.wav'))[0]).toBeCloseTo(0.01, 6)
    expect(samplesOf(files.get('02-Chorus-Mix.wav'))[0]).toBeCloseTo(0.04, 6)
  })

  it('renders each source once, lines a track up with the mix, and puts each in a folder of the pattern', async () => {
    const { batch, calls, wavs } = setup()
    const result = await batch.exportBatch({ parts: ['early', 'project', 'loop'], sources: ['b', 'mix'], pattern: '$track/$region', format: { bitDepth: 32 } })
    expect(calls.map(c => [c.onlyTrack, c.directTrack, c.besideMix, c.whole])).toEqual([[undefined, undefined, undefined, true], ['b', true, true, true]])
    expect(result.files.map(f => [f.name, f.seconds])).toEqual([['Mix/Whole-project.wav', 15], ['Pad/Whole-project.wav', 15], ['Mix/Time-selection.wav', 0.5],
      ['Pad/Time-selection.wav', 0.5], ['Mix/Verse.wav', 2], ['Pad/Verse.wav', 2]])
    // 20 ms later than it left the fader, which is what the mix waits for.
    expect(samplesOf((await wavs()).get('Pad/Verse.wav'))[0]).toBeCloseTo(0.0098, 6)
  })

  it('sets the level of a file of the mix and leaves a track at its fader', async () => {
    const { batch } = setup()
    const { files } = await batch.exportBatch({ parts: ['early'], sources: ['mix', 'a'], format: { normalize: 'peak', ceilingDbTP: -6 } })
    expect(files[0].truePeakDbTP).toBeCloseTo(-6, 1)
    expect(files.map(f => f.gainDb !== 0)).toEqual([true, false])
  })

  it('leaves out a track where it is silent and says so, and keeps the numbers of the rest', async () => {
    const { batch } = setup({ renderFor: id => ramp(20, id === 'a' ? 0 : 1) })
    const { files, silent } = await batch.exportBatch({ parts: ['early'], sources: ['mix', 'a', 'b'] })
    expect(files.map(f => f.name)).toEqual(['01-Verse-Mix.wav', '03-Verse-Pad.wav'])
    expect(silent).toEqual(['02-Verse-Bass.wav'])
    await expect(setup({ renderFor: () => ramp(20, 0) }).batch.exportBatch({ sources: ['a'] })).rejects.toThrow(/No track made any sound/)
  })

  it('refuses what cannot be made before it renders', async () => {
    const { batch, calls, project } = setup()
    const refuse = (options, why) => expect(batch.exportBatch(options)).rejects.toThrow(why)
    await refuse({ parts: ['gone'] }, /no such region: gone/)
    await refuse({ sources: ['nope'] }, /no such track.*: nope/)
    await refuse({ parts: [] }, /at least one part/)
    await refuse({ sources: [] }, /the mix or at least one track/)
    await refuse({ pattern: '$track' }, /Two files would be called/)
    await refuse({ format: { tailSeconds: 4 } }, /A tail is for the whole project/)
    await refuse({ format: { bitDepth: 24, dither: true } }, /dither is for 16 bits/)
    await refuse({ expectedRevision: project.revision - 1 }, /Stale/)
    project.apply([{ op: 'removeRegion', id: 'early' }, { op: 'removeRegion', id: 'late' }])
    await refuse({}, /There are no regions/)
    expect(calls).toHaveLength(0)
  })

  it('makes every file a FLAC when that is asked for', async () => {
    const { batch, downloads } = setup()
    const { files } = await batch.exportBatch({ parts: ['early', 'project'], format: { fileType: 'flac' } })
    expect(files.map(f => f.name)).toEqual(['01-Whole-project-Mix.flac', '02-Verse-Mix.flac'])
    for (const bytes of (await readZip(downloads[0].bytes)).values()) expect(readFlac(bytes).frames).toBeGreaterThan(0)
  })

  it('saves to a folder in place of a zip, and says where', async () => {
    const { batch, downloads, finished } = setup()
    const saved = []
    const place = { where: 'in Mixes', saveAll: async (base, files, type) => { saved.push([base, files.map(f => f.name), type]); return `${base} 2` } }
    const { name } = await batch.exportBatch({ place, format: { fileType: 'flac' } })
    expect(saved).toEqual([['My-song-files', ['01-Verse-Mix.flac', '02-Chorus-Mix.flac'], 'audio/flac']])
    expect(name).toBe('My-song-files 2')
    expect(finished[0]).toMatch(/^Exported My-song-files 2 in Mixes, 2 files, /)
    expect(downloads).toEqual([])
  })

  it('makes a file of the razor area while there is one', async () => {
    const area = { fromBeat: 1, toBeat: 5, trackIds: ['a'] }
    const { files } = await setup({ area }).batch.exportBatch({ parts: ['area'], sources: ['a'] })
    expect(files).toMatchObject([{ name: '01-Razor-area-Bass.wav', seconds: 2 }])
    await expect(setup().batch.exportBatch({ parts: ['area'] })).rejects.toThrow(/no such region: area/)
  })

  it('hands over nothing when it is cancelled, a render fails, or the project changes', async () => {
    const cancelled = setup({ during: (_p, cancel) => cancel() })
    expect(await cancelled.batch.exportBatch()).toBe(null)
    expect(cancelled.finished).toEqual(['Render cancelled.'])
    const failed = setup({ errors: ['missing take'] })
    await expect(failed.batch.exportBatch()).rejects.toThrow('Mix: missing take')
    const changed = setup({ during: p => p.apply([{ op: 'setTrack', id: 'a', label: 'Tuba' }]) })
    await expect(changed.batch.exportBatch()).rejects.toThrow(/The project changed/)
    for (const { downloads } of [cancelled, failed, changed]) expect(downloads).toEqual([])
  })
})

describe('choosing several files', () => {
  function ask (namesFor, { pickFolder = null, toFolder = false } = {}) {
    const { document, window } = parseHTML('<!doctype html><body></body>')
    const create = document.createElement.bind(document)
    document.createElement = tag => {
      const el = create(tag)
      if (tag === 'dialog') Object.assign(el, { showModal () {}, close: () => el.dispatchEvent(new window.Event('close')) })
      return el
    }
    const answer = chooseBatch(document, {
      parts: [{ id: 'project', label: 'Whole project', chosen: false }, { id: 'r', label: 'Verse', chosen: true }],
      sources: [{ id: 'mix', label: 'The mix', chosen: true }], format: { ...EXPORT_FORMAT, projectRate: 48000 }, pattern: '$region', namesFor, pickFolder, toFolder
    })
    const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }))
    return { answer, fire, dialog: document.querySelector('dialog'), find: s => document.querySelector(s) }
  }

  it('shows the names, offers a tail only with the whole project, and gives back the choices', async () => {
    const { answer, fire, dialog, find } = ask(({ parts, pattern }) => parts.map(p => `${p}:${pattern}.wav`))
    expect(find('#export-batch-names').textContent).toBe('r:$region.wav')
    const tail = () => !find('[name=tailSeconds]').closest('label').hidden
    expect(tail()).toBe(false)
    const project = find('[name=batch-part][value=project]')
    project.checked = true
    fire(project, 'change')
    expect(tail()).toBe(true)
    expect(find('#export-batch-names').textContent).toBe('project:$region.wav, r:$region.wav')
    fire(dialog.querySelector('form'), 'submit')
    expect(await answer).toMatchObject({ parts: ['project', 'r'], sources: ['mix'], pattern: '$region', format: { bitDepth: 16, tailSeconds: 2 } })
  })

  it('asks for a folder only when that is chosen, and stays open when none is given', async () => {
    const none = ask(() => ['x.wav'])
    expect(none.find('[name=saveAs]')).toBe(null)
    none.fire(none.dialog.querySelector('form'), 'submit')
    expect((await none.answer).place).toBe(null)

    const zip = ask(() => ['x.wav'], { pickFolder: () => { throw new Error('not asked for') } })
    zip.fire(zip.dialog.querySelector('form'), 'submit')
    expect((await zip.answer).place).toBe(null)

    // A session that was saved to a folder, opened in a browser with none to give.
    const elsewhere = ask(() => ['x.wav'], { toFolder: true })
    elsewhere.fire(elsewhere.dialog.querySelector('form'), 'submit')
    expect((await elsewhere.answer).place).toBe(null)

    const place = { where: 'in Mixes' }
    const replies = [async () => null, async () => { throw new Error('not allowed') }, async () => place]
    const { answer, fire, dialog, find } = ask(() => ['x.wav'], { toFolder: true, pickFolder: () => replies.shift()() })
    const submit = async () => { fire(dialog.querySelector('form'), 'submit'); await new Promise(resolve => setTimeout(resolve)) }
    await submit()
    expect([find('dialog') !== null, dialog.querySelector('[role=status]').textContent, dialog.querySelector('[type=submit]').disabled]).toEqual([true, '', false])
    await submit()
    expect(dialog.querySelector('[role=status]').textContent).toBe('The folder cannot be used: not allowed')
    await submit()
    expect((await answer).place).toBe(place)
  })

  it('stays open and says why when there is nothing to make', async () => {
    const { fire, dialog, find } = ask(() => { throw new Error('Two files would be called x.wav.') })
    expect(dialog.querySelector('[role=status]').textContent).toBe('')
    fire(dialog.querySelector('form'), 'submit')
    expect(dialog.querySelector('[role=status]').textContent).toBe('Two files would be called x.wav.')
    expect(find('dialog')).not.toBe(null)
  })
})

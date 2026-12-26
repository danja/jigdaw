// tests/web/AudioFiles.test.js
//
// The Audio files dialog over the real dispatcher, media store and clip player. The audio context is a stand-in: a file of n bytes lasts n seconds,
// and one that starts with a zero cannot be decoded.
import { beforeEach, describe, expect, it } from 'vitest'
import { parseHTML } from 'linkedom'
import { createAudioFiles } from '../../web/app/AudioFiles.js'
import { createMedia } from '../../web/app/Media.js'
import { ClipPlayer } from '../../src/engine/ClipPlayer.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'

const BASE = 'https://s.test/one/'
const hex = 'ab12cd34' + '0'.repeat(56)
const audio = (id, name, more = {}) => ({ op: 'addClip', id, track: 'kit', kind: 'audio', startBeat: 0, lengthBeats: 4, source: `${BASE}media/${name}`, offsetSeconds: 0, ...more })
let ctx, d, sources, dialog, exported
const words = () => [...dialog().querySelectorAll('section')].map(s => [s.querySelector('h3').textContent, ...[...s.querySelectorAll('li')].map(li => `${li.querySelector('strong').textContent}: ${li.querySelector('.sound-about').textContent}`)])
const press = label => [...dialog().querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === label).click()
const settled = () => new Promise(resolve => setTimeout(resolve, 5))

beforeEach(() => {
  const { document } = parseHTML('<!doctype html><body></body>')
  document.defaultView.HTMLElement.prototype.showModal = function () { this.open = true }
  document.defaultView.HTMLElement.prototype.close = function () { this.open = false }
  Object.defineProperty(document, 'baseURI', { value: 'https://page.test/' })
  dialog = () => document.querySelector('#audio-files-dialog')
  d = new OpDispatcher()
  const media = createMedia(document)
  media.rebase(BASE)
  media.put(`${BASE}media/loop.wav`, new Uint8Array(4).fill(1))
  media.put(`${BASE}media/${hex}.wav`, new Uint8Array(2).fill(1))
  media.put(`${BASE}media/rain.wav`, new Uint8Array(3).fill(1))
  media.put(`${BASE}media/rain.wav.freesound-7.ttl`, new TextEncoder().encode('<rain.wav> <http://purl.org/dc/terms/title> "Rain on tin" .'))
  sources = []
  exported = []
  const context = {
    destination: {},
    async decodeAudioData (bytes) { if (new Uint8Array(bytes)[0] === 0) throw new Error('unable to decode'); return { duration: bytes.byteLength } },
    createBufferSource () {
      const source = { calls: [], connect () {}, disconnect () {}, start () { this.calls.push('start') }, stop () { this.calls.push('stop') } }
      sources.push(source)
      return source
    }
  }
  d.apply([{ op: 'addTrack', id: 'kit', label: 'Kit' }, { op: 'addTrack', id: 'bass', label: 'Bass' }, audio('c1', 'loop.wav', { label: 'Main loop' }), audio('c2', 'loop.wav', { startBeat: 4 })])
  ctx = {
    document, media, dispatcher: d, log () {}, engine: { context },
    clipPlayer: new ClipPlayer({ context, fetchBytes: iri => media.fetchBytes(iri) }),
    runtime: { ensureRunning: async () => d },
    rack: { trackLabel: t => t.label ?? t.id },
    selection: { kind: null, ids: [] },
    arrangement: { playheadBeat: () => 8 },
    sessions: { pack: async options => { exported.push(options); return { kind: 'zip', bytes: new Uint8Array(1), audioFiles: 1, leftOut: 2 } } }
  }
  ctx.audioFiles = createAudioFiles(ctx, { download: (bytes, name) => exported.push(name) })
})

describe('the Audio files dialog', () => {
  it('lists what no clip plays first, and holds none of it decoded', async () => {
    await ctx.audioFiles.open()
    expect(words()).toEqual([
      ['Not used by any clip, 1 kB', 'ab12cd34….wav: 0:02.0, 1 kB', 'Rain on tin: 0:03.0, 1 kB'],
      ['Used', 'Main loop: 0:04.0, 1 kB, 2 clips on Kit']
    ])
    expect(ctx.clipPlayer.buffer(`${BASE}media/rain.wav`)).toBeNull()
    expect(ctx.clipPlayer.buffer(`${BASE}media/loop.wav`)).not.toBeNull()
  })

  it('calls a take what it was called when it was made, and says when that was', async () => {
    ctx.media.describe(`${BASE}media/${hex}.wav`, 'Vocals, bar 5 beat 1', new Date(2026, 11, 26, 14, 32))
    await ctx.audioFiles.open()
    expect(words()[0][1]).toMatch(/^Vocals, bar 5 beat 1: 0:02\.0, 1 kB, added .*32/)
    press('Add Vocals, bar 5 beat 1')
    await settled()
    expect(d.project.clips.at(-1).label).toBe('Vocals, bar 5 beat 1')
  })

  it('puts a file on a new track at the playhead, as one undo', async () => {
    await ctx.audioFiles.open()
    press('Add Rain on tin')
    await settled()
    expect(d.project.tracks).toHaveLength(3)
    const clip = d.project.clips.find(c => c.source.endsWith('rain.wav'))
    // 3 seconds at 120 bpm.
    expect(clip).toMatchObject({ startBeat: 8, lengthBeats: 6, label: 'Rain on tin' })
    expect(words()[1]).toContain('Rain on tin: 0:03.0, 1 kB, 1 clip on Rain on tin')
    d.undo()
    expect([d.project.tracks.length, d.project.clips.length]).toEqual([2, 2])
  })

  it('puts it on the selected track when there is one, and gives a file with no name no label', async () => {
    ctx.selection = { kind: 'track', ids: ['bass'] }
    await ctx.audioFiles.open()
    expect(dialog().textContent).toContain('Add puts one on Bass at the playhead, bar 3 beat 1.')
    press('Add ab12cd34….wav')
    press('Add ab12cd34….wav')
    await settled()
    expect(d.project.clips.filter(c => c.track === 'bass')).toHaveLength(1)
    expect(d.project.clips.find(c => c.track === 'bass').label ?? null).toBeNull()
    expect(d.project.tracks).toHaveLength(2)
  })

  it('plays one at a time, stops when pressed again, and is quiet once closed', async () => {
    await ctx.audioFiles.open()
    press('Play Main loop')
    await settled()
    press('Play Rain on tin')
    await settled()
    expect(sources.map(s => s.calls)).toEqual([['start', 'stop'], ['start']])
    press('Stop Rain on tin')
    await settled()
    expect(sources[1].calls).toEqual(['start', 'stop'])
    press('Play Rain on tin')
    await settled()
    press('Close')
    expect(sources[2].calls).toEqual(['start', 'stop'])
    expect(dialog()).toBeNull()
  })

  it('does not start a file that was still being read when the dialog closed', async () => {
    await ctx.audioFiles.open()
    press('Play Rain on tin')
    press('Close')
    await settled()
    expect(sources).toEqual([])
  })

  it('says of a file that cannot be had why, with nothing to press', async () => {
    ctx.media.remove(`${BASE}media/loop.wav`)
    ctx.media.fetchBytes = async iri => { if (!ctx.media.has(iri)) throw new Error('answered 404'); return ctx.media.get(iri).bytes.slice().buffer }
    await ctx.audioFiles.open()
    expect(words()[1]).toEqual(['Used', 'Main loop: cannot be played: answered 404, not in the project file, 2 clips on Kit'])
    expect([...dialog().querySelectorAll('button')].some(b => b.getAttribute('aria-label') === 'Play Main loop')).toBe(false)
  })

  it('exports without the unused ones only where there are any', async () => {
    await ctx.audioFiles.open()
    press('Export without unused audio')
    await settled()
    expect(exported).toEqual([{ recorded: false, usedOnly: true }, 'session-used-audio.zip'])
    expect(dialog().textContent).toContain('without 2. This project still has them all.')
    press('Close')
    for (const name of ['rain.wav', `${hex}.wav`]) ctx.media.remove(`${BASE}media/${name}`)
    await ctx.audioFiles.open()
    expect(dialog().querySelector('#audio-files-export').hidden).toBe(true)
  })

  it('says why one that no clip plays cannot be played, and asks again the next time', async () => {
    const rain = `${BASE}media/rain.wav`
    ctx.media.put(rain, new Uint8Array(3))
    await ctx.audioFiles.open()
    expect(words()[0][2]).toBe('Rain on tin: cannot be played: unable to decode, 1 kB')
    press('Close')
    ctx.media.put(rain, new Uint8Array(3).fill(1))
    await ctx.audioFiles.open()
    expect(words()[0][2]).toBe('Rain on tin: 0:03.0, 1 kB')
  })
})

describe('the list for an agent', () => {
  it('has the unused first, with what clip_add_audio takes and why one cannot be played', async () => {
    ctx.media.put(`${BASE}media/${hex}.wav`, new Uint8Array(2))
    expect(await ctx.audioFiles.forAgent()).toEqual({
      files: [
        { source: `${BASE}media/${hex}.wav`, name: 'ab12cd34….wav', problem: 'unable to decode', bytes: 2, clips: [] },
        { source: `${BASE}media/rain.wav`, name: 'Rain on tin', seconds: 3, bytes: 3, clips: [] },
        { source: `${BASE}media/loop.wav`, name: 'Main loop', seconds: 4, bytes: 4, clips: ['c1', 'c2'] }
      ],
      unused: 2
    })
    expect(dialog()).toBeNull()
  })

  it('is not of two projects', async () => {
    const list = ctx.audioFiles.forAgent()
    ctx.media.fetchBytes = async () => { ctx.media.rebase('https://s.test/two/'); return new Uint8Array(1).fill(1).buffer }
    await expect(list).rejects.toThrow(/Another project was opened/)
  })
})

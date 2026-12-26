// tests/web/MissingAudio.test.js
//
// Finding audio a session names and the page does not have, over the real dispatcher, media store and clip player. Decoding is a
// stand-in that takes a file starting with "ok" and refuses anything else, as a decoder refuses what is not audio.
import { describe, it, expect, beforeEach } from 'vitest'
import { createHash } from 'node:crypto'
import { parseHTML } from 'linkedom'
import { createMissingAudio, audioName } from '../../web/app/MissingAudio.js'
import { createMedia } from '../../web/app/Media.js'
import { ClipPlayer } from '../../src/engine/ClipPlayer.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'

const hexOf = text => createHash('sha256').update(text).digest('hex')
const file = (name, text) => ({ name, type: 'audio/wav', arrayBuffer: async () => new TextEncoder().encode(text).buffer })
const audio = (id, source, more = {}) => ({ op: 'addClip', id, track: 'kit', kind: 'audio', startBeat: Number(id.slice(1)) * 4, lengthBeats: 4, source, offsetSeconds: 0, ...more })

let ctx, d, shown, logs, missing, kick
beforeEach(() => {
  const { document } = parseHTML('<!doctype html><body></body>')
  Object.defineProperty(document, 'baseURI', { value: 'https://page.test/' })
  d = new OpDispatcher()
  const media = createMedia(document)
  media.rebase('https://page.test/sessions/one/')
  media.fetchBytes = async iri => { if (!media.has(iri)) throw new Error('answered 404'); return media.get(iri).bytes.slice().buffer }
  const clipPlayer = new ClipPlayer({
    context: { decodeAudioData: async bytes => { if (!new TextDecoder().decode(bytes).startsWith('ok')) throw new Error('unable to decode'); return {} } },
    fetchBytes: iri => media.fetchBytes(iri)
  })
  shown = []
  logs = []
  ctx = { document, dispatcher: d, media, clipPlayer, log: (message, kind) => logs.push(`${kind}: ${message}`), rack: { trackLabel: t => t.label, draw () {} } }
  missing = createMissingAudio(ctx, { show: what => shown.push(what) })
  kick = media.iriFor(hexOf('ok kick'), 'wav')
  d.apply([{ op: 'addTrack', id: 'kit', label: 'Kit' }])
})
const source = id => d.project.clip(id).source
const undone = () => d.history().done

describe('audioName', () => {
  it('is the file name, with a content name cut short', () => {
    expect(audioName('https://x.test/a/my%20loop.wav')).toBe('my loop.wav')
    expect(audioName(kick)).toMatch(/^[0-9a-f]{8}…\.wav$/)
    expect(audioName('data:audio/wav;base64,AAAA')).toBe('an embedded file')
    expect(audioName('https://x.test/100%.wav')).toBe('100%.wav')
  })
})

describe('what is missing', () => {
  it('is nothing, and nothing is said of it, when every file is there or there is none', async () => {
    await missing.check()
    ctx.media.put(kick, new TextEncoder().encode('ok kick'))
    d.apply([audio('c1', kick)])
    await missing.check()
    expect(missing.list()).toEqual([])
    expect(shown).toEqual([null, null])
  })

  it('is each file once, with every clip it silences and the track by name', async () => {
    d.apply([audio('c1', kick), audio('c2', kick), audio('c3', 'https://x.test/loop.wav')])
    await missing.check()
    expect(missing.list()).toMatchObject([{ source: kick, clips: ['c1', 'c2'], why: 'answered 404' }, { source: 'https://x.test/loop.wav', clips: ['c3'] }])
    expect(shown.at(-1).names[1]).toBe('loop.wav on Kit')
  })

  it('is asked for again, and gone when the file has come', async () => {
    d.apply([audio('c1', kick)])
    await missing.check()
    ctx.media.put(kick, new TextEncoder().encode('ok kick'))
    await shown.at(-1).retry()
    expect(missing.list()).toEqual([])
    expect(shown.at(-1)).toBeNull()
  })

  it('is not said over a session opened meanwhile', async () => {
    d.apply([audio('c1', kick)])
    const checking = missing.check()
    ctx.media.rebase('https://page.test/sessions/two/')
    await checking
    expect(shown).toEqual([])
  })
})

describe('files a person chooses', () => {
  it('go back by what is in them whatever they are called, with no edit when it is the very file', async () => {
    d.apply([audio('c1', kick), audio('c2', 'https://x.test/loop.wav')])
    await missing.check()
    const before = d.revision
    expect(await missing.supply([file('renamed.wav', 'ok kick')])).toEqual({ unmatched: [] })
    expect(d.revision).toBe(before)
    expect(missing.list().map(m => m.source)).toEqual(['https://x.test/loop.wav'])
    // Held under the session, so the next save carries it.
    expect(ctx.media.ofSession()).toEqual([kick, `${kick}.about.ttl`])
  })

  it('are matched by name next, for every clip of that file, locked ones too, in one step that undoes', async () => {
    const loop = 'https://x.test/loop.wav'
    d.apply([audio('c1', loop), audio('c2', loop, { locked: true }), audio('c3', kick)])
    await missing.check()
    await missing.supply([file('loop.wav', 'ok loop'), file('stranger.wav', 'ok stranger')])
    const found = ctx.media.iriFor(hexOf('ok loop'), 'wav')
    expect([source('c1'), source('c2'), source('c3')]).toEqual([found, found, kick])
    expect(undone().at(-1)).toBe('Replace an audio file')
    expect(logs.at(-1)).toMatch(/error: stranger.wav is none of the missing files/)
    await d.undo()
    expect([source('c1'), source('c2')]).toEqual([loop, loop])
  })

  it('need no name in common when one is missing and one is chosen, and are not guessed at otherwise', async () => {
    d.apply([audio('c1', 'https://x.test/a.wav')])
    await missing.check()
    expect(await missing.supply([file('p.wav', 'ok p'), file('q.wav', 'ok q')])).toEqual({ unmatched: ['p.wav', 'q.wav'] })
    await missing.supply([file('p.wav', 'ok p')])
    expect(source('c1')).toBe(ctx.media.iriFor(hexOf('ok p'), 'wav'))
  })

  it('replace the one clip asked about when its file is there, and every clip when it is missing', async () => {
    ctx.media.put(kick, new TextEncoder().encode('ok kick'))
    const gone = 'https://x.test/gone.wav'
    d.apply([audio('c1', kick), audio('c2', kick), audio('c3', gone), audio('c4', gone)])
    await missing.check()
    await missing.supply([file('new.wav', 'ok new')], { clipId: 'c1' })
    const made = ctx.media.iriFor(hexOf('ok new'), 'wav')
    expect([source('c1'), source('c2')]).toEqual([made, kick])
    await missing.supply([file('new.wav', 'ok new')], { clipId: 'c3' })
    expect([source('c3'), source('c4')]).toEqual([made, made])
  })

  it('change nothing when they are not audio', async () => {
    d.apply([audio('c1', kick)])
    await missing.check()
    const before = d.revision
    await expect(missing.supply([file('notes.wav', 'not audio')])).rejects.toThrow('notes.wav cannot be read as audio: unable to decode')
    expect(d.revision).toBe(before)
    expect(missing.list()).toHaveLength(1)
  })

  it('are not used on a session opened while they were read', async () => {
    d.apply([audio('c1', kick)])
    await missing.check()
    const supplying = missing.supply([file('kick.wav', 'ok kick')])
    ctx.media.rebase('https://page.test/sessions/two/')
    await expect(supplying).rejects.toThrow(/Another session was opened/)
  })
})

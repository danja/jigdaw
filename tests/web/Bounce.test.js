// tests/web/Bounce.test.js
//
// The page's use of the render: what Export WAV hands over, and what Freeze track changes in the project. The
// render itself is a stand-in here that returns a buffer; a real one is checked in a browser (TODO.md).
import { describe, it, expect } from 'vitest'
import { createBounce, RENDERS } from '../../web/app/Bounce.js'
import { RENDER_MODES } from '../../src/mcp/tools/audioTools.js'
import { Project } from '../../src/model/Project.js'
import { readFlac } from '../../src/testing/FlacReader.js'
import { Transport } from '../../src/engine/Transport.js'
import { readZip } from '../../src/host/Zip.js'
import { decodeState } from '../../src/host/StateCodec.js'

const buffer = (left, right = left, sampleRate = 48000) => ({
  length: left.length, sampleRate, numberOfChannels: 2,
  getChannelData: c => (c === 0 ? left : right)
})
const tone = frames => Float32Array.from({ length: frames }, (_, i) => Math.sin(i / 20) * 0.5)

function setup ({ area = null, rendered = buffer(tone(480000)), errors = [], renderFor = null, progressOpened = () => {}, arrivals = {}, missing = [], claimed = null } = {}) {
  const project = new Project()
  project.apply([{ op: 'addTrack', id: 't1', label: 'Bass' }, { op: 'addTrack', id: 't2' }])
  project.label = 'My song'
  const logs = []
  const downloads = []
  const media = new Map()
  const titles = []
  const calls = []
  const dispatcher = {
    project,
    transport: () => Transport.fromProject(project, 48000),
    apply: changes => project.apply(changes) && { ok: true },
    alignTracks: true,
    missing: () => missing,
    claimRefusal: () => claimed,
    getNodeState: async () => null,
    // An edit through any dispatcher but the one handed out would be a step of its own, so it is refused.
    async grouped (fn) {
      const { apply, addPlugin } = dispatcher
      const refuse = () => { throw new Error('an edit outside the group that is running') }
      Object.assign(dispatcher, { apply: refuse, addPlugin: refuse })
      try { return await fn({ ...dispatcher, apply, addPlugin: async (iri, node) => {
        const id = node.id ?? project.nextId('node')
        return { ...apply([{ ...node, op: 'addNode', pluginIri: iri, id }]), nodeId: id }
      } }) } finally { Object.assign(dispatcher, { apply, addPlugin }) }
    },
    withWiringHeld: fn => fn(),
    addPlugin: async (pluginIri, node) => {
      const id = node.id ?? project.nextId('node')
      return { ...dispatcher.apply([{ ...node, op: 'addNode', pluginIri, id }]), nodeId: id }
    },
    engineNode: id => ({ profile: { audioOutputs: id === 'n1' ? 1 : 0 } })
  }
  dispatcher.apply = changes => { try { project.apply(changes); return { ok: true } } catch (error) { return { ok: false, message: error.message } } }
  const ctx = {
    document: { baseURI: 'https://s.test/' },
    log: (message, kind = 'info') => logs.push({ message, kind }),
    dispatcher,
    runtime: { ensureRunning: async () => dispatcher, shapeValidator: async () => ({}) },
    hostConfig: { schedulerLookaheadMs: 200, schedulerTickMs: 50, maxTrackDelayMs: 100 },
    hostCapabilities: new Set(),
    arrangement: { razorArea: () => area },
    engine: { context: { sampleRate: 48000 }, inputTrackIds: () => [] },
    media: { fetchBytes: async () => new ArrayBuffer(0), iriFor: (hex, ext) => `https://s.test/media/${hex}.${ext}`, put: (iri, bytes, type) => media.set(iri, { bytes, type }), describe: (iri, title) => titles.push(title) },
    rack: { trackLabel: (track, index) => track.label ?? `Track ${index + 1}` }
  }
  const bounce = createBounce(ctx, {
    showProgress: (_document, _label, _action, options) => {
      progressOpened(options)
      return { update () {}, finish () {} }
    },
    download: (bytes, name, type) => downloads.push({ bytes, name, type }),
    bounceFn: async options => { calls.push(options); options.onProgress?.(0.5); const buf = renderFor ? renderFor(options.onlyTrack) : rendered; return { buffer: buf, seconds: buf.length / 48000, errors, trackLatencySeconds: (arrivals[options.onlyTrack] ?? 0) / 48000, mixLatencySeconds: Math.max(0, ...Object.values(arrivals)) / 48000 } }
  })
  return { bounce, ctx, project, logs, downloads, media, titles, calls }
}

describe('export', () => {
  it('uses the live plugin state without editing the saved state or the project revision', async () => {
    const { bounce, calls, ctx, project } = setup()
    project.apply([{ op: 'addNode', id: 'fx', pluginIri: 'https://s.test/fx', track: 't1', state: '{"old":true}' }])
    const revision = project.revision
    const bytes = Uint8Array.of(7, 42).buffer
    ctx.dispatcher.getNodeState = async id => id === 'fx' ? { bytes } : null
    await bounce.exportWav()
    expect(decodeState(calls[0].snapshot.nodes[0].state)).toEqual({ bytes })
    expect(project.node('fx').state).toBe('{"old":true}')
    expect(project.revision).toBe(revision)
  })

  it('tells the render which plugins the page is playing without, so it does not wait for them again', async () => {
    const { bounce, calls } = setup({ missing: [{ nodeId: 'fx', label: 'Visitor', plugin: 'https://s.test/fx', why: 'its host is down' }] })
    await bounce.exportWav()
    expect([...calls[0].missing]).toEqual([['fx', 'Visitor is not loaded, so this is not the whole sound. Load it again or remove it. its host is down']])
  })

  it('refuses a mix whose project changed while plugin state was being read', async () => {
    const { bounce, calls, ctx, project } = setup()
    project.apply([{ op: 'addNode', id: 'fx', pluginIri: 'https://s.test/fx', track: 't1' }])
    ctx.dispatcher.getNodeState = async () => {
      project.apply([{ op: 'setTrack', id: 't1', label: 'Changed' }])
      return null
    }
    await expect(bounce.exportWav()).rejects.toThrow('The project changed while preparing the render')
    expect(calls).toHaveLength(0)
  })

  it('hands over the mix as a WAV named for the project, and says how big it is', async () => {
    const { bounce, downloads, logs, calls } = setup()
    const { bytes, name } = await bounce.exportWav()
    expect(name).toBe('My-song.wav')
    // By identity: a deep comparison of two megabytes of samples spends twenty seconds proving nothing more.
    expect(downloads).toHaveLength(1)
    expect(downloads[0].bytes).toBe(bytes)
    expect([downloads[0].name, downloads[0].type]).toEqual(['My-song.wav', 'audio/wav'])
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF')
    expect(calls[0].onlyTrack).toBe(null)
    expect(calls[0].seconds).toBeGreaterThan(8)
    expect(logs.at(-1).message).toMatch(/Exported My-song\.wav, 10\.0 seconds/)
  })

  it('writes the file as it is asked to, with the tail asked for', async () => {
    const { bounce, downloads, calls, logs } = setup()
    const result = await bounce.exportWav({ format: { bitDepth: 24, sampleRate: 44100, channels: 1, normalize: 'loudness', targetLufs: -23, tailSeconds: 5 } })
    const view = new DataView(downloads[0].bytes.buffer)
    expect([view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)]).toEqual([1, 44100, 24])
    expect(result).toMatchObject({ bitDepth: 24, channels: 1, sampleRate: 44100, frames: 441000, shortByDb: 0 })
    expect(result.levels.loudness.integratedLufs).toBeCloseTo(-23, 1)
    expect(logs.at(-1).message).toMatch(/-23\.0 LUFS, true peak .* dBTP, lowered by \d+\.\d dB$/)
    await bounce.exportWav()
    expect(calls[0].seconds - calls[1].seconds).toBeCloseTo(3, 6)
  })

  it('hands over a FLAC with the samples of the WAV', async () => {
    const { bounce, downloads, logs } = setup()
    const { bytes: wav } = await bounce.exportWav({ format: { bitDepth: 24 } })
    const { bytes, name, fileType } = await bounce.exportWav({ format: { fileType: 'flac', bitDepth: 24 } })
    expect([name, fileType, downloads[1].type]).toEqual(['My-song.flac', 'flac', 'audio/flac'])
    const { channels, sampleRate } = readFlac(bytes)
    expect(sampleRate).toBe(48000)
    const data = Buffer.from(wav.buffer, 44)
    expect(channels[0].length).toBe(data.length / 6)
    expect(channels.every((samples, c) => samples.every((s, i) => s === data.readIntLE((2 * i + c) * 3, 3)))).toBe(true)
    expect(logs.at(-1).message).toMatch(/Exported My-song\.flac/)
  })

  it('hands over an AIFF with the samples of the WAV', async () => {
    const { bounce, downloads } = setup()
    const { bytes: wav } = await bounce.exportWav({ format: { bitDepth: 24 } })
    const { bytes, name } = await bounce.exportWav({ format: { fileType: 'aiff', bitDepth: 24 } })
    expect([name, downloads[1].type]).toEqual(['My-song.aiff', 'audio/aiff'])
    const [little, big] = [Buffer.from(wav.buffer, 44), Buffer.from(bytes.buffer, 54)]
    expect(big.length).toBe(little.length)
    expect(Array.from({ length: big.length / 3 }, (_, i) => big.readIntBE(i * 3, 3) - little.readIntLE(i * 3, 3)).every(d => d === 0)).toBe(true)
  })

  it('exports the time of the razor area, and says so when there is none', async () => {
    const { bounce } = setup({ area: { fromBeat: 2, toBeat: 6, trackIds: ['t1'] } })
    expect(await bounce.exportWav({ scope: 'area' })).toMatchObject({ name: 'My-song-area.wav', frames: 96000 })
    await expect(setup().bounce.exportWav({ scope: 'area' })).rejects.toThrow('There is no razor area.')
  })

  it('refuses a format it cannot write before rendering, and a tail on a part of the piece', async () => {
    const { bounce, project, calls } = setup()
    await expect(bounce.exportWav({ format: { bitDepth: 20 } })).rejects.toThrow(/bitDepth is 16, 24 or 32/)
    project.apply([{ op: 'addRegion', id: 'r', startBeat: 0, lengthBeats: 4 }])
    await expect(bounce.exportWav({ scope: 'region', regionId: 'r', format: { tailSeconds: 1 } })).rejects.toThrow(/A tail is for the whole project/)
    expect(calls).toEqual([])
    await expect(bounce.exportWav()).resolves.toMatchObject({ bitDepth: 16 })
  })

  it('says when peaks over full scale are cut off, and not of a float file', async () => {
    const { bounce, logs } = setup({ rendered: buffer(tone(96000).map(x => x * 3)) })
    await bounce.exportWav()
    expect(logs.at(-1).message).toMatch(/over full scale, so the loudest peaks are cut off/)
    await bounce.exportWav({ format: { bitDepth: 32 } })
    expect(logs.at(-1).message).not.toMatch(/full scale/)
  })

  it('does not download when cancelled and can export again afterwards', async () => {
    let first = true
    const { bounce, downloads } = setup({
      progressOpened ({ cancel }) {
        if (first) cancel()
        first = false
      }
    })
    await bounce.exportWav()
    expect(downloads).toHaveLength(0)
    expect(bounce.busy).toBe(false)
    await bounce.exportWav()
    expect(downloads).toHaveLength(1)
  })

  it('reports each ten percent as it renders, and what could not be loaded as an error', async () => {
    const { bounce, logs } = setup({ errors: ['plugin x failed'] })
    await bounce.render()
    expect(logs.some(l => /rendering 50%/.test(l.message))).toBe(true)
    expect(logs.at(-1)).toEqual({ message: 'render: plugin x failed', kind: 'error' })
  })

  it('does not start a second render while one runs, and can render again after', async () => {
    const { bounce } = setup()
    const first = bounce.render({ announce: false })
    await expect(bounce.render()).rejects.toThrow(/already running/)
    await first
    expect(bounce.busy).toBe(false)
    await bounce.render({ announce: false })
  })
})

describe('track rendering', () => {
  it('unloads plugins on freeze and restores them and the source clips on unfreeze', async () => {
    const { bounce, project, calls } = setup()
    project.apply([
      { op: 'addNode', id: 'fx', pluginIri: 'https://s.test/fx', track: 't1' },
      { op: 'setTrack', id: 't1', audioInput: 'fx' },
      { op: 'addClip', id: 'original', kind: 'midi', track: 't1', startBeat: 0, lengthBeats: 4 }
    ])
    await bounce.toggleFreeze('t1')
    expect(calls[0].onlyTrack).toBe('t1')
    expect(project.nodes).toHaveLength(0)
    expect(project.track('t1').freezeState).toBeTruthy()
    expect(project.clip('original').muted).toBe(true)
    expect(project.clips.find(c => c.kind === 'audio')).toMatchObject({ track: 't1', startBeat: 0 })
    await bounce.toggleFreeze('t1')
    expect(project.track('t1').freezeState).toBeUndefined()
    expect(project.track('t1').audioInput).toBe('fx')
    expect(project.nodes.map(n => n.id)).toEqual(['fx'])
    expect(project.clips.map(c => [c.id, c.muted])).toEqual([['original', false]])
  })

  it('prints a bus before its fader, keeps the routes and blocks duplicate live input until unfreeze', async () => {
    const { bounce, project, calls } = setup()
    project.apply([
      { op: 'addTrack', id: 'fx-return' },
      { op: 'setTrack', id: 't2', output: 't1' },
      { op: 'setTrackChannel', track: 't1', gain: 0.4, pan: -0.3 },
      { op: 'addSend', id: 's1', from: 't1', to: 'fx-return', tap: 'pre' }
    ])
    await bounce.toggleFreeze('t1')
    expect(calls[0]).toMatchObject({ preFader: true, onlyTrack: 't1' })
    expect(project.track('t1')).toMatchObject({ routedAudioMuted: true, channel: { gain: 0.4, pan: -0.3 } })
    expect(project.track('t2').output).toBe('t1')
    expect(project.sends[0]).toMatchObject({ id: 's1', from: 't1', to: 'fx-return', tap: 'pre' })
    await bounce.toggleFreeze('t1')
    expect(project.track('t1').routedAudioMuted).toBeUndefined()
    expect(project.track('t2').output).toBe('t1')
  })

  it('does not start a render on a track another agent has claimed', async () => {
    const { bounce, calls } = setup({ claimed: 'Bass is claimed by drums' })
    await expect(bounce.renderTrackAs('t1', 'freeze', { by: 'mixer' })).rejects.toThrow('Bass is claimed by drums')
    expect(calls).toHaveLength(0)
  })

  it('tells an agent what was made, or why nothing was', async () => {
    const { bounce, ctx, project } = setup()
    const labels = []
    const { grouped } = ctx.dispatcher
    const through = Object.create(ctx.dispatcher, { grouped: { value: (fn, options) => { labels.push(options.label); return grouped(fn) } } })
    project.apply([{ op: 'addNode', id: 'fx', pluginIri: 'https://s.test/fx', track: 't1' }])
    const before = project.revision
    await expect(bounce.renderTrackAs('t1', 'freeze', { through, expectedRevision: before - 1 })).rejects.toThrow(/Stale/)
    await expect(bounce.renderTrackAs('t1', 'unfreeze', { through })).rejects.toThrow(/not frozen/)
    await expect(bounce.renderTrackAs('gone', 'freeze', { through })).rejects.toThrow(/no longer available/)
    expect(project.revision).toBe(before)

    const made = await bounce.renderTrackAs('t1', 'freeze', { through, expectedRevision: before })
    expect(project.clip(made.clipId)).toMatchObject({ track: 't1', kind: 'audio' })
    await expect(bounce.renderTrackAs('t1', 'replace', { through })).rejects.toThrow(/Unfreeze this track first/)
    expect(await bounce.renderTrackAs('t1', 'unfreeze', { through })).toEqual({ trackId: 't1' })
    // Through the dispatcher it was given, which is what signs it.
    expect(labels).toEqual(['Freeze track', 'Unfreeze track'])
  })

  it('answers an agent with null when the person cancels, changes nothing, and shows whose render it was', async () => {
    const shown = []
    const { bounce, project } = setup({ progressOpened: ({ cancel, by }) => { shown.push(by); cancel?.() } })
    const before = project.revision
    expect(await bounce.renderTrackAs('t1', 'adjacent', { by: 'drums' })).toBeNull()
    await bounce.exportWav({ by: 'bass' })
    await bounce.renderTrack('t1')
    expect(shown).toEqual(['drums', 'bass', null])
    expect(project.revision).toBe(before)
  })

  it('has a name for every mode the tool offers, and no other', () => {
    expect(Object.keys(RENDERS).sort()).toEqual([...RENDER_MODES].sort())
  })

  it('keeps the original project intact when a freeze is silent', async () => {
    const { bounce, project, logs } = setup({ rendered: buffer(new Float32Array(480000)) })
    await bounce.toggleFreeze('t1')
    expect(project.clips).toEqual([])
    expect(project.track('t1').freezeState).toBeUndefined()
    expect(logs.at(-1).message).toMatch(/silent/)
  })

  it('consolidates the enabled range and preserves the pieces outside it', async () => {
    const { bounce, project, calls } = setup()
    project.apply([
      { op: 'setTransport', loopStart: 2, loopEnd: 6, loopEnabled: true },
      { op: 'addClip', kind: 'audio', track: 't1', startBeat: 0, lengthBeats: 8, source: 'https://s.test/take.wav' }
    ])
    await bounce.renderTrack('t1', 'consolidate')
    expect(calls[0].snapshot.nodes).toEqual([])
    const clips = [...project.clips].sort((a, b) => a.startBeat - b.startBeat)
    expect(clips.map(c => [c.startBeat, c.lengthBeats])).toEqual([[0, 2], [2, 4], [6, 2]])
    expect(clips[1].source).not.toBe(clips[0].source)
    expect(clips[2].source).toBe(clips[0].source)
    expect(clips[2].offsetSeconds).toBe(3)
  })
})

describe('a range, and stems', () => {
  it('exports a named region with the tempo map and no samples outside it', async () => {
    const { bounce, project, calls } = setup()
    project.apply([
      { op: 'setTransport', tempoPoints: [{ atBeat: 0, bpm: 120 }, { atBeat: 4, bpm: 60 }] },
      { op: 'addRegion', id: 'bridge', label: 'Pont / retour', startBeat: 2, lengthBeats: 3 }
    ])
    const { name, bytes } = await bounce.exportWav({ scope: 'region', regionId: 'bridge' })
    expect(name).toBe('My-song-Pont-retour.wav')
    expect(calls[0].captureRange).toEqual({ start: 48000, end: 144000 })
    expect(calls[0].seconds).toBe(3)
    expect(bytes.byteLength).toBe(44 + 96000 * 4)
  })

  it('does not render a region deleted before the export begins', async () => {
    const { bounce, calls, downloads } = setup()
    await expect(bounce.exportWav({ scope: 'region', regionId: 'missing' })).rejects.toThrow('That region is no longer available')
    expect(calls).toHaveLength(0)
    expect(downloads).toHaveLength(0)
  })

  it('renders just the stored loop when requested, even if looping is off', async () => {
    const { bounce, project, calls, downloads } = setup()
    project.apply([{ op: 'setTransport', loopStart: 4, loopEnd: 12, loopEnabled: false }])
    const { name, bytes } = await bounce.exportWav({ scope: 'loop' })
    expect(name).toBe('My-song-loop.wav')
    expect(calls[0].seconds).toBeCloseTo(6, 6)
    expect(bytes.byteLength).toBe(44 + (6 - 2) * 48000 * 4)
    expect(downloads).toHaveLength(1)
  })

  it('exports the whole project by default even if a longer loop is enabled', async () => {
    const { bounce, project, calls } = setup()
    project.apply([{ op: 'setTransport', loopStart: 4, loopEnd: 80, loopEnabled: true }])
    const { name } = await bounce.exportWav()
    expect(name).toBe('My-song.wav')
    expect(calls[0].seconds).toBeCloseTo(8 + 2, 6)
    expect(project.transport.loopEnabled).toBe(true)
  })

  it('does not download an incomplete mix', async () => {
    const { bounce, downloads } = setup({ errors: ['missing take'] })
    await expect(bounce.exportWav()).rejects.toThrow('missing take')
    expect(downloads).toHaveLength(0)
  })

  it('reports the exported stereo levels and refuses a stale revision', async () => {
    const { bounce, downloads, project, logs } = setup()
    await expect(bounce.exportWav({ expectedRevision: project.revision + 1 })).rejects.toThrow(/stale project revision/i)
    expect(downloads).toHaveLength(0)
    const mix = await bounce.exportWav({ expectedRevision: project.revision })
    expect(mix.revision).toBe(project.revision)
    expect(mix.levels.fullScale).toBe(0)
    expect(mix.levels.peakDbFS).toBeLessThan(0)
    expect(mix.levels.loudness.integratedLufs).toBeLessThan(0)
    expect(mix.levels.loudness.truePeakDbTP).toBeGreaterThanOrEqual(mix.levels.peakDbFS)
    expect(logs.at(-1).message).toContain(`${mix.levels.loudness.integratedLufs.toFixed(1)} LUFS, true peak ${mix.levels.loudness.truePeakDbTP.toFixed(1)} dBTP`)
    expect(downloads).toHaveLength(1)
  })

  it('renders each track that makes sound alone, leaves out one that is silent, and zips the rest', async () => {
    const { bounce, project, calls, downloads } = setup({ renderFor: track => (track === 't1' ? buffer(tone(48000)) : buffer(new Float32Array(48000))) })
    project.apply([{ op: 'addNode', id: 'n1', track: 't1', pluginIri: 'https://example.org/p/' }, { op: 'addNode', id: 'n2', track: 't2', pluginIri: 'https://example.org/p/' }])
    const result = await bounce.exportStems()
    expect(calls.map(c => c.onlyTrack)).toEqual(['t1'])
    expect(result.name).toBe('My-song-stems.zip')
    expect(result.entries).toEqual(['01-Bass.wav'])
    const files = await readZip(downloads[0].bytes)
    expect([...files.keys()]).toEqual(['01-Bass.wav'])
  })

  it('offers an audio clip\'s track as a stem though no plugin is on it, and keeps stems numbered in order', async () => {
    const { bounce, project } = setup()
    project.apply([{ op: 'addNode', id: 'n1', track: 't1', pluginIri: 'https://example.org/p/' },
      { op: 'addClip', track: 't2', kind: 'audio', startBeat: 0, lengthBeats: 4, source: 'https://example.org/a.wav' }])
    const result = await bounce.exportStems()
    expect(result.entries).toEqual(['01-Bass.wav', '02-Track-2.wav'])
  })

  const clipOn = track => ({ op: 'addClip', track, kind: 'audio', startBeat: 0, lengthBeats: 4, source: 'https://example.org/a.wav' })

  it('takes a bus and not what feeds it, at the fader, and leaves out a muted track', async () => {
    const { bounce, project, calls } = setup()
    project.apply([{ op: 'addTrack', id: 'bus', label: 'Bus' }, { op: 'addTrack', id: 'off' }, { op: 'setTrack', id: 't1', output: 'bus' },
      { op: 'setTrackChannel', track: 'off', muted: true }, clipOn('t1'), clipOn('t2'), clipOn('off')])
    expect((await bounce.exportStems()).entries).toEqual(['01-Track-2.wav', '02-Bus.wav'])
    expect(calls.every(c => c.directTrack && c.besideMix && !c.preFader)).toBe(true)
  })

  it('exports the tracks chosen, whatever they are, in the project\'s order, and says which cannot be', async () => {
    const { bounce, project } = setup()
    project.apply([{ op: 'addTrack', id: 'bus' }, { op: 'addTrack', id: 'bare' }, { op: 'setTrack', id: 't1', output: 'bus' }, clipOn('t1'), clipOn('t2')])
    expect((await bounce.exportStems({ trackIds: ['t2', 't1'] })).entries).toEqual(['01-Bass.wav', '02-Track-2.wav'])
    await expect(bounce.exportStems({ trackIds: ['nope'] })).rejects.toThrow(/no such track: nope/)
    await expect(bounce.exportStems({ trackIds: ['bare'] })).rejects.toThrow(/bare has nothing on it that makes sound/)
    await expect(bounce.exportStems({ trackIds: [] })).rejects.toThrow(/choose at least one/)
  })

  it('writes stems in the format asked for, says which are cut off, and will not set their level', async () => {
    const loud = tone(48000).map(v => v * 100)
    const { bounce, project, downloads } = setup({ renderFor: track => buffer(track === 't1' ? loud : tone(48000)) })
    project.apply([clipOn('t1'), clipOn('t2')])
    expect(await bounce.exportStems({ format: { fileType: 'flac', bitDepth: 24 } })).toMatchObject({ entries: ['01-Bass.flac', '02-Track-2.flac'], overFullScale: ['01-Bass.flac'] })
    expect([...(await readZip(downloads[0].bytes)).values()].map(b => String.fromCharCode(...b.subarray(0, 4)))).toEqual(['fLaC', 'fLaC'])
    expect(await bounce.exportStems({ format: { bitDepth: 32 } })).not.toHaveProperty('overFullScale')
    await expect(bounce.exportStems({ format: { normalize: 'peak' } })).rejects.toThrow(/add up/)
  })

  it('holds each stem back by as much as the mix does', async () => {
    const click = new Float32Array(48000)
    click[100] = 0.5
    const { bounce, project, downloads } = setup({ renderFor: () => buffer(click), arrivals: { t1: 512, t2: 0 } })
    project.apply([clipOn('t1'), clipOn('t2')])
    const starts = async () => [...(await readZip(downloads.at(-1).bytes)).values()].map(wav => {
      const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
      for (let frame = 0; ; frame++) if (view.getInt16(44 + frame * 4, true) !== 0) return frame
    })
    await bounce.exportStems()
    expect(await starts()).toEqual([100, 612])
  })

  it('names a track left out for its silence', async () => {
    const { bounce, project } = setup({ renderFor: track => (track === 't1' ? buffer(tone(48000)) : buffer(new Float32Array(48000))) })
    project.apply([clipOn('t1'), clipOn('t2')])
    expect(await bounce.exportStems()).toMatchObject({ entries: ['01-Bass.wav'], silent: ['Track 2'] })
  })

  it('refuses to download a stem archive when a render has errors', async () => {
    const { bounce, project, downloads } = setup({ errors: ['missing take'] })
    project.apply([{ op: 'addClip', track: 't1', kind: 'audio', startBeat: 0, lengthBeats: 4, source: 'https://example.org/a.wav' }])
    await expect(bounce.exportStems()).rejects.toThrow('missing take')
    expect(downloads).toHaveLength(0)
  })

  it('says so when nothing makes sound, and when every track came out silent', async () => {
    const empty = setup()
    await expect(empty.bounce.exportStems()).rejects.toThrow(/no track makes sound/)
    const quiet = setup({ renderFor: () => buffer(new Float32Array(48000)) })
    quiet.project.apply([{ op: 'addNode', id: 'n1', track: 't1', pluginIri: 'https://example.org/p/' }])
    await expect(quiet.bounce.exportStems()).rejects.toThrow(/no track made any sound/)
    expect(quiet.bounce.busy).toBe(false)
  })

  it('will not start a second render while stems are being made', async () => {
    const { bounce, project } = setup()
    project.apply([{ op: 'addNode', id: 'n1', track: 't1', pluginIri: 'https://example.org/p/' }])
    const first = bounce.exportStems()
    await expect(bounce.exportStems()).rejects.toThrow(/already running/)
    await first
  })

  it('puts stems in the project below their originals as one edit, over the whole piece whatever the loop is', async () => {
    const { bounce, project, media, titles, calls, downloads } = setup({ arrivals: { t1: 480 } })
    project.apply([clipOn('t1'), clipOn('t2'), { op: 'setTransport', loopStart: 1, loopEnd: 2, loopEnabled: true }])
    const { revision } = project
    const { stems } = await bounce.stemsToClips()
    expect(project.revision).toBe(revision + 1)
    expect(project.orderedTracks.map(t => t.id)).toEqual(['t1', stems[0].trackId, 't2', stems[1].trackId])
    expect(project.track(stems[0].trackId)).toMatchObject({ label: 'Bass (stem)', renderLatencySeconds: 0.01 })
    expect(stems.every(s => media.has(project.clip(s.clipId).source))).toBe(true)
    expect(titles).toEqual(stems.map(s => project.track(s.trackId).label))
    expect(calls.every(c => c.seconds > 2 && c.captureRange === null)).toBe(true)
    expect(downloads).toEqual([])
  })

  it('leaves the project as it was when stems are refused, claimed, cancelled or overtaken by an edit', async () => {
    const attempt = async (given, before = () => {}, options = {}) => {
      const s = setup(given)
      s.project.apply([clipOn('t1')])
      before(s)
      const { revision } = s.project
      const result = await s.bounce.stemsToClips(options).catch(error => error.message)
      return { ...s, result, edits: s.project.revision - revision }
    }
    const soloed = await attempt({}, s => s.project.apply([{ op: 'setTrackChannel', track: 't1', soloed: true }]))
    expect(soloed.result).toMatch(/Turn Solo off first/)
    expect((await attempt({ claimed: 'bass has it' })).result).toBe('bass has it')
    expect((await attempt({}, undefined, { expectedRevision: 99 })).result).toMatch(/Stale/)
    const cancelled = await attempt({ progressOpened: ({ cancel }) => cancel() })
    expect([cancelled.result, cancelled.edits, cancelled.bounce.busy]).toEqual([null, 0, false])
    let edit
    const overtaken = await attempt({ renderFor: () => { edit(); return buffer(tone(4800)) } }, s => { edit = () => s.project.apply([{ op: 'addTrack', id: 'new' }]) })
    expect(overtaken.result).toMatch(/project changed/)
    expect(overtaken.project.tracks.length).toBe(3)
    expect(overtaken.media.size).toBe(0)
  })
})

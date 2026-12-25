// bin/check-levels.js
//
// Live levels in a real Chrome, asked for by an agent through the bridge and read off the Mixer, against signals of known
// level: one on the left alone, one with a side inverted, one too loud on the right alone, and a bus. An AnalyserNode mixes to
// mono and so gets all of them wrong, and a test without a browser has none to get wrong.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createBridge, MCP_PATH } from '../src/mcp/BridgeServer.js'
import { readHostConfig } from '../src/host/HostConfig.js'
import { encodeWav } from '../src/host/Wav.js'
import { withChrome, waitFor, sleep } from './chrome-session.js'

const config = readHostConfig(JSON.parse(await readFile(new URL('../web/host.json', import.meta.url), 'utf8')))
const bridge = createBridge({ callTimeoutMs: config.bridgeCallTimeoutMs })
const port = await bridge.listen(config.bridgePort)
const client = new Client({ name: 'levels-check', version: '1' })

const ask = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text)
async function call (name, args) {
  const result = await ask(name, args)
  assert.equal(result.ok, true, `${name}: ${result.error}`)
  return result
}

/** A steady 1 kHz tone, 48 frames to the cycle so its peak is on a sample, as a file of its own. */
function tone (left, right, seconds = 16) {
  const side = level => Float32Array.from({ length: seconds * 48000 }, (_, i) => level * Math.sin(i * Math.PI / 24))
  return 'data:audio/wav;base64,' + Buffer.from(encodeWav([side(left), side(right)], 48000, { float: true })).toString('base64')
}
const dB = amplitude => 20 * Math.log10(amplitude)
const near = (value, expected, what, within = 0.1) => assert.ok(value !== null && Math.abs(value - expected) <= within, `${what}: ${value}, expected ${expected}`)

try {
  const result = await withChrome(async ({ send, session, evaluate, openTab, base }) => {
    await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
    await send('Page.bringToFront', {}, session)
    await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
    await evaluate(`(() => {
      const step = document.querySelector('#show-step')
      step.value = 'advanced'
      step.dispatchEvent(new Event('change', { bubbles: true }))
      document.querySelector('#bridge-token').value = ${JSON.stringify(bridge.token)}
      document.querySelector('#bridgebar').requestSubmit()
    })()`, { gesture: true })
    await waitFor('pairing', () => bridge.connected)
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}${MCP_PATH}`)))

    const track = async (label, left, right) => {
      const { trackId } = await call('track_add', { label })
      if (left !== undefined) await call('clip_add_audio', { trackId, source: tone(left, right), startBeat: 0, lengthBeats: 32 })
      return trackId
    }
    const hard = await track('Left only', 0.5, 0)
    const inverted = await track('Inverted', 0.4, -0.4)
    const loud = await track('Loud right', 0, 1.5)
    const quiet = await track('Empty')
    const { trackId: bus } = await call('track_bus', { trackIds: [hard, quiet], label: 'Bus' })

    // A real click, which is what lets a page make a sound.
    await evaluate("document.querySelector('#tab-mixer')?.click()", { gesture: true })
    await evaluate('window.__jigdaw.engine.context.resume()', { gesture: true })
    await call('transport_play', {})
    const began = Date.now()
    const heard = await call('levels_read', { seconds: 2 })
    const took = Date.now() - began
    assert.equal(heard.playing, true)
    assert.ok(took >= 1500, `it listened for the two seconds asked for: ${took} ms`)
    const of = id => heard.tracks.find(t => t.trackId === id)
    near(of(hard).seconds, 2, 'seconds measured', 0.1)
    near(of(hard).left.peakDbFS, dB(0.5), 'left only, left peak')
    near(of(hard).peakDbFS, dB(0.5), 'left only, peak')
    assert.equal(of(hard).right.peakDbFS, null)
    near(of(bus).left.peakDbFS, dB(0.5), 'the bus carries it')
    near(of(inverted).peakDbFS, dB(0.4), 'inverted, peak')
    near(of(inverted).correlation, -1, 'inverted, correlation', 0.001)
    near(of(loud).right.peakDbFS, dB(1.5), 'loud right, peak')
    assert.ok(of(loud).fullScale > 0, 'the loud side is counted at full scale')
    assert.equal(of(quiet).peakDbFS, null)
    near(heard.master.left.peakDbFS, dB(0.9), 'master, left')
    near(heard.master.right.peakDbFS, dB(1.1), 'master, right: the inverted tone takes 0.4 off')
    console.log(`An agent read ${heard.tracks.length} tracks and the master in one call, each side right to 0.1 dB`)

    // The same moment by the other road: an offline render of the passage.
    const offline = await call('audio_measure', { trackId: hard, fromBeat: 1, toBeat: 3 })
    near(of(hard).rmsDbFS, offline.track.rmsDbFS, 'live and offline RMS agree on the track')
    near(heard.master.rmsDbFS, offline.master.rmsDbFS, 'live and offline RMS agree on the master')
    console.log('audio_measure, rendering the same tones offline, agrees with it')

    // A 1 kHz tone on both sides is as loud in LUFS as its peak is in dBFS; unlike sides count by their mean power.
    const loudness = dB(Math.sqrt((0.9 ** 2 + 1.1 ** 2) / 2))
    const played = await call('levels_read', { seconds: 4 })
    for (const name of ['momentaryLufs', 'shortTermLufs', 'integratedLufs']) near(played.master.loudness[name], loudness, name)
    // Held since the start, which on a busy computer is late and so part way through a cycle. That edge passes between the samples by up to
    // 1.01 dB more than the tone does (worked out for each of its 48 frames), and is truly there to be measured.
    const { truePeakDbTP } = played.master.loudness
    assert.ok(truePeakDbTP > dB(1.1) - 0.1 && truePeakDbTP < dB(1.1) + 1.1, `true peak: ${truePeakDbTP}, expected ${dB(1.1)} and up to 1.01 more`)
    const passage = await call('audio_measure', { fromBeat: 1, toBeat: 9 })
    near(passage.master.loudness.integratedLufs, loudness, 'offline, integrated')
    near(passage.master.loudness.shortTermMaxLufs, loudness, 'offline, short-term')
    const figures = () => evaluate(`Object.fromEntries([...document.querySelectorAll('.loudness dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent]))`)
    const shown = await waitFor('the loudness on the master strip', async () => { const f = await figures(); return f['Short-term'] !== 'none yet' && f })
    assert.equal(parseFloat(shown.Integrated).toFixed(0), loudness.toFixed(0))
    await evaluate("document.querySelector('.loudness-reset').click()", { gesture: true })
    await waitFor('the reset', async () => (await figures())['Short-term'] === 'none yet')
    console.log(`Loudness is right live and offline, Reset clears it, and the strip shows ${JSON.stringify(shown)}`)

    // Every track from one render, and the live readings of each beside it.
    const every = await call('audio_measure', { fromBeat: 1, toBeat: 3 })
    assert.deepEqual(every.tracks.map(t => t.trackId), heard.tracks.map(t => t.trackId))
    for (const t of every.tracks) {
      const live = of(t.trackId)
      for (const side of ['left', 'right']) {
        if (live[side].rmsDbFS === null) assert.equal(t[side].rmsDbFS, null, `${t.label}, ${side}`)
        else near(t[side].rmsDbFS, live[side].rmsDbFS, `${t.label}, ${side}`)
      }
      if (t.rmsDbFS !== null) near(t.bands.mid, t.rmsDbFS, `${t.label}, all in the band of a 1 kHz tone`)
    }
    near(every.tracks.find(t => t.trackId === inverted).correlation, -1, 'inverted, offline correlation', 0.001)
    console.log(`One render measured ${every.tracks.length} tracks, each side agreeing with the live levels`)

    const drawn = await waitFor('the meters to show the tones', async () => {
      const seen = await evaluate(`(() => {
        const of = el => ({ sides: ['left', 'right'].map(s => el.querySelectorAll('.meter[data-side=' + s + '] i.on, .meter[data-side=' + s + '] i.hot').length),
          text: el.querySelector('.meter-readout').textContent, clip: el.querySelector('.meter-clip').getClientRects().length > 0,
          width: el.querySelector('.meter-pair').getBoundingClientRect().width })
        return Object.fromEntries([...document.querySelectorAll('.meter-group')].filter(el => el.getClientRects().length).map(el => [el.getAttribute('aria-label'), of(el)]))
      })()`)
      return seen['Level of the master']?.sides[0] > 0 && seen['Level of Left only']?.sides[0] > 0 && seen
    })
    assert.equal(drawn['Level of Left only'].sides[1], 0, 'nothing lit on the silent side')
    assert.equal(drawn['Level of Left only'].text, '-6.0 dB')
    assert.equal(drawn['Level of Left only'].clip, false)
    assert.ok(drawn['Level of Inverted'].sides.every(n => n > 0), 'both sides lit for an inverted signal')
    assert.equal(drawn['Level of Loud right'].clip, true, 'a clip on one side lights Clip')
    assert.equal(drawn['Level of the master'].clip, true)
    assert.ok(drawn['Level of the master'].width > 10, 'the bars have a width')
    console.log(`The Mixer shows both sides: ${JSON.stringify(drawn)}`)

    // Moved on without being stopped, to where nothing plays: it is measured there, and not where it was.
    await call('transport_play', { fromBeat: 40 })
    const moved = await call('levels_read', { seconds: 1 })
    assert.ok(moved.beat >= 42 && moved.beat < 48, `it moved to beat 40 and listened: ${moved.beat}`)
    assert.equal(moved.master.peakDbFS, null, 'the tones have ended by there')
    assert.ok(moved.master.loudness.seconds < 2, 'the loudness is of what is heard since the move')
    await call('transport_play', { fromBeat: 0 })
    near((await call('levels_read', { seconds: 1 })).tracks.find(t => t.trackId === hard).peakDbFS, dB(0.5), 'moved back')

    // The longest thing a readout can say, inside every channel.
    const outside = await evaluate(`(() => [...document.querySelectorAll('.mixer-channel')].filter(channel => {
      const readout = channel.querySelector('.meter-readout')
      const was = readout.textContent
      readout.textContent = '-99.9 dB'
      const over = readout.getBoundingClientRect().right > channel.getBoundingClientRect().right || readout.scrollWidth > readout.clientWidth + 1
      readout.textContent = was
      return over
    }).length)()`)
    assert.equal(outside, 0, 'a readout runs past the edge of its channel')

    // The same tones as a file, whose loudness is that of the passage.
    await send('Browser.setDownloadBehavior', { behavior: 'deny' })
    const file = await call('audio_export_mix', {})
    near(file.levels.loudness.integratedLufs, loudness, 'the exported mix', 0.3)

    // The two versions of an edit, heard: a preview goes straight to the speakers, so what reaches them is tapped here.
    await call('transport_stop', {})
    const compared = await call('audio_compare', {
      trackId: hard, fromBeat: 0, toBeat: 8,
      changes: [inverted, loud].map(track => ({ op: 'setTrackChannel', track, muted: true })).concat({ op: 'setTrackChannel', track: hard, gain: 0.5 })
    })
    await evaluate(`(() => {
      const { context } = window.__jigdaw.engine
      const connect = AudioNode.prototype.connect
      AudioNode.prototype.connect = function (to, ...rest) {
        if (to === context.destination) { window.__heard = context.createAnalyser(); connect.call(this, window.__heard) }
        return connect.call(this, to, ...rest)
      }
    })()`)
    const reaching = async (action, matchLoudness) => {
      const { gainDb } = await call('audio_preview', { action, previewId: compared.previewId, matchLoudness })
      await sleep(400)
      const peak = await evaluate(`(() => {
        const samples = new Float32Array(window.__heard.fftSize)
        window.__heard.getFloatTimeDomainData(samples)
        return samples.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0)
      })()`)
      await call('audio_preview', { action: 'stop' })
      return { gainDb, peak }
    }
    const asIs = await reaching('before', false)
    const matched = await reaching('before', true)
    const quieter = await reaching('after', true)
    // The analyser's mix to mono is no matter here: each is held against the same signal.
    near(asIs.peak, 1, 'the louder version as it is', 0.01)
    near(dB(matched.peak / asIs.peak), compared.matchGainDb.before, 'the louder version is turned down by what was said')
    near(compared.matchGainDb.before, compared.delta.master.integratedLu, 'by the difference in loudness')
    assert.ok(compared.matchGainDb.before < -10, `there was a difference to match: ${compared.matchGainDb.before}`)
    assert.equal(quieter.gainDb, 0)
    near(quieter.peak, 0.125, 'the quieter version is left alone', 0.002)
    await call('transport_play', {})
    console.log(`A preview was turned down ${(-matched.gainDb).toFixed(1)} dB to match the other, measured at the speakers`)

    // Another tab in front. Animation frames stop there; measuring must not.
    const other = await openTab()
    await send('Page.bringToFront', {}, other.session)
    await sleep(500)
    const visibility = await evaluate('document.visibilityState')
    const behind = await call('levels_read', { seconds: 1, trackIds: [hard] })
    near(behind.tracks[0].left.peakDbFS, dB(0.5), 'behind another tab')
    assert.equal(behind.tracks.length, 1)
    console.log(`Behind another tab (visibilityState ${visibility}) it still measures`)
    await send('Page.bringToFront', {}, session)

    // Undo takes a strip down and redo makes a new one under the same id, which a meter left on the old one would not hear.
    await call('track_set_channel', { trackId: loud, muted: true })
    // Long enough since the Reset above that beginning again cannot be mistaken for carrying on.
    await sleep(2500)
    const before = (await call('levels_read', { seconds: 3 })).master.loudness.seconds
    await call('track_remove', { trackId: inverted })
    await call('history_undo', {})
    await call('transport_stop', {})
    await call('transport_play', {})
    const again = await call('levels_read', { seconds: 1 })
    assert.ok(again.master.loudness.seconds < before, `Play begins the loudness again: ${before} seconds, then ${again.master.loudness.seconds}`)
    near(again.tracks.find(t => t.trackId === inverted).peakDbFS, dB(0.4), 'a track brought back by undo')
    assert.deepEqual([again.tracks.find(t => t.trackId === loud).silenced, again.tracks.find(t => t.trackId === loud).peakDbFS], [true, null])
    await call('transport_stop', {})
    await sleep(1300)
    const stopped = await call('levels_read', { seconds: 1 })
    assert.deepEqual([stopped.playing, stopped.master.peakDbFS], [false, null])
    console.log('A track brought back by undo is measured again, a muted one says so, and a stopped piece says it is stopped')

    // A whole piece opened at once, whose strips are made after its last plugin has loaded and with no edit after that.
    await evaluate(`(() => {
      const menu = document.querySelector('#preset')
      menu.value = [...menu.options].find(o => o.textContent.trim() === 'Fugue').value
      document.querySelector('#presetbar').requestSubmit()
    })()`, { gesture: true })
    await waitFor('the piece', async () => {
      const { tracks } = await call('levels_read', { seconds: 0.5 })
      return tracks.length > 0 && !tracks.some(t => t.trackId === quiet && t.label === 'Empty')
    }, 30000)
    await waitFor('its plugins', () => evaluate(`window.__jigdaw.dispatcher.project.nodes.length > 0 && window.__jigdaw.dispatcher.project.nodes.every(n => window.__jigdaw.dispatcher.engineNode(n.id))`), 30000)
    await waitFor('its strips', () => evaluate('window.__jigdaw.engine.trackIds().length === window.__jigdaw.dispatcher.project.tracks.length'), 30000)
    await call('transport_play', {})
    const piece = await waitFor('its first track to be heard', async () => {
      const read = await call('levels_read', { seconds: 3 })
      return read.master.peakDbFS !== null && read
    })
    assert.ok(piece.tracks.every(t => t.seconds > 2), `every track of an opened piece is measured: ${JSON.stringify(piece.tracks.map(t => t.seconds))}`)
    assert.ok(piece.tracks.some(t => t.peakDbFS !== null), 'a track of an opened piece is heard')
    await call('transport_stop', {})
    console.log(`A piece opened at once has all ${piece.tracks.length} of its tracks measured`)
    return { code: 0, lines: ['levels: all as expected'] }
  })
  for (const line of result.lines) console.log(line)
  process.exitCode = result.code
} finally {
  await client.close()
  await bridge.close()
}

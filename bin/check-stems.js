// bin/check-stems.js
//
// Stems are only worth having if they add up to the mix. In a real Chrome: tracks straight to the master, tracks through a bus with a
// plugin holding its sound back, and a send to a return, each playing one click of its own size. The stems the page exports are read
// back out of the zip, summed sample by sample and compared with the page's own render of the mix.
//
//   npm run check:stems   exit 0 they add up, 1 they do not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { withChrome, waitFor } from './chrome-session.js'
import { readZip } from '../src/host/Zip.js'
import { readFlac } from '../src/testing/FlacReader.js'

const build = `(async () => {
  const j = window.__jigdaw, d = j.dispatcher
  const wav = level => {
    const n = 480, bytes = new Uint8Array(44 + n * 2), v = new DataView(bytes.buffer)
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true)
    v.setUint16(22, 1, true); v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
    w(36, 'data'); v.setUint32(40, n * 2, true); v.setInt16(44, Math.round(level * 32767), true)
    return 'data:audio/wav;base64,' + btoa(String.fromCharCode(...bytes))
  }
  const must = r => { if (!r.ok) throw new Error(r.message); return r }
  must(d.apply(['plain', 'left', 'right', 'bus', 'return'].map(id => ({ op: 'addTrack', id, label: id }))))
  const { nodeId } = must(await d.addPlugin(location.origin + '/plugins/lookahead/', { track: 'bus' }))
  must(d.setParameter(nodeId, 'position', 512))
  must(d.apply([
    { op: 'setTrack', id: 'bus', audioInput: nodeId },
    { op: 'setTrack', id: 'left', output: 'bus' }, { op: 'setTrack', id: 'right', output: 'bus' },
    { op: 'addSend', id: 's', from: 'plain', to: 'return', level: 0.5 },
    { op: 'setTrackChannel', track: 'left', gain: 0.5 },
    ...[['plain', 1, 0.25], ['left', 2, 0.5], ['right', 3, 0.125]].map(([track, startBeat, level]) =>
      ({ op: 'addClip', track, kind: 'audio', startBeat, lengthBeats: 1, source: wav(level), offsetSeconds: 0 }))
  ]))
  const grab = URL.createObjectURL
  let zip
  URL.createObjectURL = blob => { zip = blob; return grab.call(URL, blob) }
  const said = await j.bounce.exportStems(__OPTIONS__)
  URL.createObjectURL = grab
  const { buffer } = await j.bounce.render({ announce: false })
  const clicks = data => { const at = []; for (let i = 0; i < data.length; i++) if (Math.abs(data[i]) > 1e-4) at.push([i, data[i]]); return at }
  const bytes = new Uint8Array(await zip.arrayBuffer())
  let text = ''
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return { entries: said.entries, mix: [0, 1].map(c => clicks(buffer.getChannelData(c))), zip: btoa(text) }
})()`

/** The clicks in a 16 bit stereo WAV or a 24 bit FLAC, as [frame, value] for each channel. */
function clicksOf (wav) {
  if (String.fromCharCode(...wav.subarray(0, 4)) === 'fLaC') {
    const { channels, bits } = readFlac(wav)
    return channels.map(samples => [...samples].map((v, i) => [i, v / 2 ** (bits - 1)]).filter(([, v]) => Math.abs(v) > 1e-4))
  }
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const channels = v.getUint16(22, true)
  const out = Array.from({ length: channels }, () => [])
  for (let at = 44, i = 0; at + 1 < wav.byteLength; at += 2, i++) {
    const value = v.getInt16(at, true) / 32768
    if (Math.abs(value) > 1e-4) out[i % channels].push([Math.floor(i / channels), value])
  }
  return out
}

const exportWith = options => withChrome(async ({ base, send, session, evaluate }) => {
  await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
  await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
  return evaluate(build.replace('__OPTIONS__', JSON.stringify(options)))
}, { flags: ['--autoplay-policy=no-user-gesture-required'] })

/** The stems' clicks added together, as frame -> value, for one channel. */
async function sumOf ({ zip }, channel) {
  const sum = new Map()
  for (const wav of (await readZip(new Uint8Array(Buffer.from(zip, 'base64')))).values()) {
    for (const [frame, value] of clicksOf(wav)[channel]) sum.set(frame, (sum.get(frame) ?? 0) + value)
  }
  return sum
}

function matches (sum, mix) {
  assert.deepEqual([...sum.keys()].sort((a, b) => a - b), mix.map(([frame]) => frame), 'the stems have their clicks where the mix has')
  // Each WAV is rounded to 16 bits.
  for (const [frame, value] of mix) assert.ok(Math.abs(sum.get(frame) - value) < 1e-3, `at ${frame} the stems add up to ${sum.get(frame)} and the mix is ${value}`)
}

try {
  const whole = await exportWith({})
  assert.equal(whole.mix[0].length, 3, 'the mix has the three clicks, or there is nothing to compare')
  assert.deepEqual(whole.entries, ['01-plain.wav', '02-bus.wav', '03-return.wav'])
  for (const channel of [0, 1]) matches(await sumOf(whole, channel), whole.mix[channel])
  console.log(`Three stems add up to the mix, clicks at ${whole.mix[0].map(([frame]) => frame).join(', ')}`)

  // The two tracks inside the bus, which were left out in silence when a stem was made by muting everything else.
  const inner = await exportWith({ trackIds: ['right', 'left'], format: { fileType: 'flac', bitDepth: 24 } })
  assert.deepEqual(inner.entries, ['01-left.flac', '02-right.flac'])
  for (const channel of [0, 1]) matches(await sumOf(inner, channel), inner.mix[channel].slice(1))
  console.log('Two tracks chosen from inside a bus line up with the mix too, as 24 bit FLACs')
  // Into the project instead: every choice of tracks leaves the mix as it was, and one undo takes them out.
  await Promise.all([undefined, ['plain'], ['left'], ['left', 'bus'], ['return']].map(async trackIds => {
    const { before, after, undone, tracks } = await withChrome(async ({ base, send, session, evaluate }) => {
      await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
      await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
      await evaluate(build.replace('__OPTIONS__', '{}'))
      return evaluate(`(async () => {
        const { bounce, dispatcher } = window.__jigdaw
        const mix = async () => {
          const { buffer } = await bounce.render({ announce: false })
          return [0, 1].map(c => [...buffer.getChannelData(c)].map((v, i) => [i, v]).filter(([, v]) => Math.abs(v) > 1e-6))
        }
        const before = await mix()
        const reply = await window.jigdaw.mcp.call('stems_to_clips', ${JSON.stringify({ trackIds })})
        if (!reply.ok) throw new Error(reply.error)
        const after = await mix()
        const tracks = dispatcher.project.tracks.length
        await dispatcher.undo()
        return { before, after, tracks, undone: dispatcher.project.tracks.map(t => [t.id, t.channel.muted]) }
      })()`)
    }, { flags: ['--autoplay-policy=no-user-gesture-required'] })
    const said = trackIds?.join(' and ') ?? 'the whole mix'
    assert.equal(before[0].length, 3)
    assert.equal(tracks, 5 + (trackIds?.length ?? 3))
    for (const c of [0, 1]) {
      assert.deepEqual(after[c].map(([frame]) => frame), before[c].map(([frame]) => frame), `the clicks stay where they were with ${said} as clips`)
      before[c].forEach(([frame, value], i) => assert.ok(Math.abs(after[c][i][1] - value) < 1e-6, `at ${frame} the mix was ${value} and is ${after[c][i][1]} with ${said} as clips`))
    }
    assert.deepEqual(undone, ['plain', 'left', 'right', 'bus', 'return'].map(id => [id, false]), 'one undo puts the tracks back')
  }))
  console.log('The mix is the same with stems in the project, for five choices of tracks')
  // The person's way in: the button, the boxes, and a phone.
  await withChrome(async ({ base, send, session, evaluate }) => {
    await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
    await send('Page.bringToFront', {}, session)
    await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
    await evaluate(build.replace('__OPTIONS__', '{}'))
    await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: true }, session)
    await evaluate(`document.querySelector('#export-stems').click()`, { gesture: true })
    await waitFor('the stems dialog', () => evaluate('!!document.querySelector("dialog[open] input[name=stem]")'))
    const shown = await evaluate(`[...document.querySelectorAll('input[name=stem]')].map(b => [b.closest('label').textContent, b.checked, b.closest('label').getBoundingClientRect().height >= 44])`)
    assert.deepEqual(shown, [['plain', true, true], ['left (already in its bus)', false, true], ['right (already in its bus)', false, true], ['bus', true, true], ['return', true, true]])
    const fits = await evaluate(`(() => { const r = document.querySelector('dialog[open]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth })()`)
    assert.ok(fits, 'the dialog fits a phone')
    if (process.argv[2]) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' }, session)
      await writeFile(process.argv[2], Buffer.from(data, 'base64'))
    }
    await evaluate(`(() => {
      window.__zips = []
      const make = URL.createObjectURL
      URL.createObjectURL = blob => { if (blob.type === 'application/zip') window.__zips.push(blob.size); return make.call(URL, blob) }
      document.querySelectorAll('input[name=stem]').forEach(b => { b.checked = b.value === 'left' })
      document.querySelector('dialog[open] button[type=submit]').click()
    })()`, { gesture: true })
    await waitFor('the export', () => evaluate('window.__zips.length === 1'))
    assert.match(await evaluate('document.querySelector("#log").textContent'), /exported .*-stems\.zip, 1 stem,/)
  }, { flags: ['--autoplay-policy=no-user-gesture-required'] })
  console.log('The Stems button offers the tracks on a phone, and exports the one chosen')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}

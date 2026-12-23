// bin/check-missing-audio.js
//
// A session whose audio files are not there, in a real Chrome: the page says so without being asked, an export is refused and not
// made with a hole in it, an agent can see it, and files chosen in the browser's own file dialog put the sound back.
//
//   npm run check:missing-audio [screenshot.png]   exit 0 all of that holds, 1 it does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withChrome, waitFor } from './chrome-session.js'
import { Project } from '../src/model/Project.js'
import { writeProject } from '../src/rdf/ProjectWriter.js'
import { encodeWav } from '../src/host/Wav.js'

const tone = hz => new Uint8Array(encodeWav([Float32Array.from({ length: 24000 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * hz * i / 48000))], 48000))
const kick = tone(110)
const loop = tone(440)
const hex = createHash('sha256').update(kick).digest('hex')

function project (base) {
  const made = new Project()
  const clip = (id, startBeat, source) => ({ op: 'addClip', id, track: 'kit', kind: 'audio', startBeat, lengthBeats: 1, source, offsetSeconds: 0 })
  const beside = `${base}/sessions/check/media/${hex}.wav`
  made.apply([{ op: 'addTrack', id: 'kit', label: 'Kit' }, clip('c1', 0, beside), clip('c2', 1, beside), clip('c3', 2, `${base}/nowhere/loop.wav`)])
  return made
}

const folder = await mkdtemp(join(tmpdir(), 'jiggy-audio-'))
try {
  const paths = { kick: join(folder, 'found in a drawer.wav'), loop: join(folder, 'loop.wav'), session: join(folder, 'session.ttl') }
  await writeFile(paths.kick, kick)
  await writeFile(paths.loop, loop)

  const result = await withChrome(async ({ base, send, session, evaluate, onEvent }) => {
    await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
    await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
    const bar = () => evaluate(`(() => {
      const root = document.querySelector('#load-progress')
      return { shown: root.getClientRects().length > 0, words: root.querySelector('span').textContent,
        buttons: [...root.querySelectorAll('button')].filter(b => b.getClientRects().length > 0).map(b => b.textContent) }
    })()`)
    const status = () => evaluate('window.jigdaw.mcp.call("status", {}, { by: "mixer" })')
    const mix = () => evaluate(`window.__jigdaw.bounce.render({ announce: false }).then(({ buffer, errors }) => ({
      errors, peak: buffer.getChannelData(0).reduce((m, x) => Math.max(m, Math.abs(x)), 0) }))`)
    const alone = await status()
    assert.equal(alone.missingAudio, undefined)
    assert.equal((await bar()).shown, false)

    // A session that names two files nobody has, one by its content beside the session and one somewhere else, opened as a person opens one.
    await writeFile(paths.session, writeProject(project(base), { iri: `${base}/sessions/check/`, created: '2026-01-01T00:00:00Z' }))
    const { root } = await send('DOM.getDocument', {}, session)
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#openfile' }, session)
    await send('DOM.setFileInputFiles', { files: [paths.session], nodeId }, session)
    const told = await waitFor('the page to say so', async () => { const b = await bar(); return b.shown && b.buttons.includes('Find files') && b })
    assert.match(told.words, /^2 audio files were not found: [0-9a-f]{8}…\.wav on Kit, loop\.wav on Kit\. Their clips are silent until they are found\.$/)
    assert.deepEqual((await status()).missingAudio.map(m => m.clips), [['c1', 'c2'], ['c3']])
    const holed = await mix()
    assert.equal(holed.errors.length, 2)
    const exported = await evaluate('window.jigdaw.mcp.call("audio_export_mix", {}, { by: "mixer" })')
    assert.equal(exported.ok, false)
    console.log('Two missing files were named, an agent saw them, and the export was refused')

    for (const width of [320, 390, 1280]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: width < 720 }, session)
      const size = await evaluate(`(() => {
        const root = document.querySelector('#load-progress')
        const buttons = [...root.querySelectorAll('button')].filter(b => b.getClientRects().length > 0).map(b => b.getBoundingClientRect())
        return { page: document.documentElement.scrollWidth, window: innerWidth, bar: root.getBoundingClientRect().height, low: Math.min(...buttons.map(b => b.height)), right: Math.max(...buttons.map(b => b.right)) }
      })()`)
      assert.ok(size.page <= size.window && size.right <= size.window && size.low >= 44 && size.bar < 350, `the bar at ${width}: ${JSON.stringify(size)}`)
    }
    if (process.argv[2]) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' }, session)
      await writeFile(process.argv[2], Buffer.from(data, 'base64'))
    }

    // The browser's own dialog, answered with files as a person would.
    await send('Page.setInterceptFileChooserDialog', { enabled: true }, session)
    const choose = async (press, files) => {
      const asked = new Promise(resolve => onEvent('Page.fileChooserOpened', session, resolve))
      await evaluate(press, { gesture: true })
      const { backendNodeId, mode } = await asked
      await send('DOM.setFileInputFiles', { files, backendNodeId }, session)
      return mode
    }
    const revision = await evaluate('window.__jigdaw.dispatcher.revision')
    const mode = await choose('[...document.querySelectorAll("#load-progress button")].find(b => b.textContent === "Find files").click()', [paths.kick, paths.loop])
    assert.equal(mode, 'selectMultiple')
    await waitFor('the bar to go', async () => !(await bar()).shown)
    assert.equal(await evaluate('window.__jigdaw.dispatcher.revision'), revision + 1, 'only the file that is not the original is an edit')
    assert.equal((await status()).missingAudio, undefined)
    const whole = await mix()
    assert.deepEqual(whole.errors, [])
    assert.ok(whole.peak > 0.1, `the clips are heard: ${whole.peak}`)
    const again = await evaluate('window.jigdaw.mcp.call("project_save", { expectedRevision: window.__jigdaw.dispatcher.revision }, { by: "mixer" }).then(p => ({ kind: p.kind, audioFiles: p.audioFiles }))')
    assert.deepEqual(again, { kind: 'zip', audioFiles: 2 })
    console.log('Both files were chosen in the dialog, one matched by content and one by name, and the next save holds them')

    // One clip given another file, from the editor under the timeline.
    await evaluate('document.querySelector("#clip-c2").click()')
    await waitFor('the clip editor', () => evaluate('document.querySelector("#audio-replace")?.getClientRects().length > 0'))
    assert.equal(await choose('document.querySelector("#audio-replace").click()', [paths.loop]), 'selectSingle')
    const sources = () => evaluate('window.__jigdaw.dispatcher.project.clips.map(c => c.source)')
    await waitFor('the clip to change', async () => { const [, second, third] = await sources(); return second === third })
    const [first, second] = await sources()
    assert.notEqual(first, second)
    console.log('One clip was given another file and its neighbour kept its own')
    return { code: 0, lines: ['Missing audio is said, refused in an export, and put back'] }
  }, { flags: ['--window-size=1280,800'] })
  for (const line of result.lines) console.log(line)
  process.exitCode = result.code
} finally {
  await rm(folder, { recursive: true, force: true })
}

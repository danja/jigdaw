// bin/check-visuals.js
//
// The pictures that move with the music, in a real Chrome from the desktop launcher: nothing until it is opened, a picture that moves
// while a piece plays, the time it takes from the page, full screen, a phone, the calm look where less movement was asked for, and a video.
//
//   npm run check:visuals [screenshot.png]   exit 0 all of that holds, 1 it does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withChrome, waitFor } from './chrome-session.js'

const folder = await mkdtemp(join(tmpdir(), 'jiggy-visuals-'))
const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0
try {
  const result = await withChrome(async ({ base, send, session, evaluate }) => {
    const click = selector => evaluate(`document.querySelector('${selector}').click()`, { gesture: true })
    const shown = selector => evaluate(`document.querySelector('${selector}').getClientRects().length > 0`)
    const open = async () => {
      await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
      await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
    }
    await send('Page.bringToFront', {}, session)
    await open()
    assert.equal(await shown('#visuals'), false)
    const revision = await evaluate('window.__jigdaw.dispatcher.revision')

    // A piece that thumps: eight seconds of a kick as one clip, so there is something for the picture to follow.
    await evaluate(`(async () => {
      const n = 48000 * 8, bytes = new Uint8Array(44 + n * 2), v = new DataView(bytes.buffer)
      const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true)
      v.setUint16(22, 1, true); v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
      w(36, 'data'); v.setUint32(40, n * 2, true)
      for (let i = 0; i < n; i++) { const t = i / 48000, k = t % 0.5; v.setInt16(44 + i * 2, 20000 * Math.exp(-k * 6) * Math.sin(2 * Math.PI * 60 * t) + 5000 * Math.sin(2 * Math.PI * 330 * t), true) }
      const done = window.__jigdaw.dispatcher.apply([{ op: 'addTrack', id: 'kit' },
        { op: 'addClip', track: 'kit', kind: 'audio', startBeat: 0, lengthBeats: 16, source: URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })), offsetSeconds: 0 }])
      if (!done.ok) throw new Error(done.message)
    })()`)
    const picture = () => evaluate(`(() => {
      const c = document.querySelector('#visuals-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let sum = 0, hash = 0
      for (let i = 0; i < d.length; i += 4) { sum += d[i] + d[i + 1] + d[i + 2]; hash = (hash * 31 + d[i + 1]) | 0 }
      return { width: c.width, mean: sum / d.length * 4 / 3, hash }
    })()`)

    // With the pointer, where a person would find it, in the view the page starts in.
    const at = await evaluate(`(() => { const b = document.querySelector('#visuals-open').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }, session)
    assert.equal(await shown('#visuals'), true)
    assert.equal(await evaluate('document.activeElement.id'), 'visuals-look')
    await new Promise(resolve => setTimeout(resolve, 500))
    assert.ok((await picture()).mean < 2, 'silence is dark')
    await click('#play')
    await waitFor('a picture', async () => (await picture()).mean > 8)
    const [one, two] = [await picture(), await new Promise(resolve => setTimeout(resolve, 200)).then(picture)]
    assert.notEqual(one.hash, two.hash, 'the picture moves')
    console.log(`The picture is dark in silence and moves with the piece (${two.width} pixels across)`)

    // What it costs the page: the longest wait for a timer with it open.
    const waits = await evaluate(`new Promise(resolve => {
      const gaps = []; let last = performance.now()
      const timer = setInterval(() => { const now = performance.now(); gaps.push(now - last); last = now; if (gaps.length === 200) { clearInterval(timer); gaps.sort((a, b) => a - b); resolve({ usual: gaps[100], late: gaps[190] }) } }, 10)
    })`)
    assert.ok(waits.late < 60, `the page is held up: ${JSON.stringify(waits)}`)
    console.log(`A 10 ms timer came after ${waits.usual.toFixed(0)} ms as a rule and ${waits.late.toFixed(0)} ms at the slowest twentieth`)

    for (const look of await evaluate('[...document.querySelector("#visuals-look").options].map(o => o.value)')) {
      await evaluate(`(() => { const s = document.querySelector('#visuals-look'); s.value = '${look}'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      await waitFor(`the look ${look}`, async () => (await picture()).mean > 3)
    }
    assert.match(await evaluate('document.querySelector("#visuals-canvas").getAttribute("aria-label")'), /Drift$/)
    await evaluate(`(() => { const s = document.querySelector('#visuals-look'); s.value = 'liquid'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await new Promise(resolve => setTimeout(resolve, 2500))
    const snap = async path => writeFile(path, Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, session)).data, 'base64'))
    if (process.argv[2]) await snap(process.argv[2])

    await click('#visuals-full')
    await waitFor('full screen', () => evaluate('document.fullscreenElement?.id === "visuals"'))
    await waitFor('the button to say so', () => evaluate('document.querySelector("#visuals-full").textContent === "Leave full screen"'))
    assert.ok((await picture()).mean > 15, 'the picture carries on at the new size and does not start from black')
    await waitFor('the controls to fade', () => evaluate('document.querySelector("#visuals").classList.contains("quiet")'))
    if (process.argv[2]) await snap(process.argv[2].replace(/(\.png)?$/, '-full.png'))
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 200, y: 200 }, session)
    await waitFor('the controls to come back', () => evaluate('!document.querySelector("#visuals").classList.contains("quiet")'))
    await click('#visuals-full')
    await waitFor('the window again', () => evaluate('document.fullscreenElement === null'))
    console.log('Every look drew, and it filled the screen and came back')

    for (const width of [320, 390, 1280]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: width < 720 }, session)
      const fit = await evaluate(`(() => {
        const box = document.querySelector('#visuals').getBoundingClientRect()
        const controls = [...document.querySelectorAll('.visuals-bar button, .visuals-bar select')].filter(b => b.getClientRects().length > 0).map(b => b.getBoundingClientRect())
        return { page: document.documentElement.scrollWidth, window: innerWidth, left: box.left, right: box.right, top: box.top, low: Math.min(...controls.map(b => b.height)), out: controls.some(b => b.right > box.right + 1) }
      })()`)
      assert.ok(fit.page <= fit.window && fit.left >= 0 && fit.right <= fit.window && fit.top >= 0 && fit.low >= (width < 720 ? 44 : 24) && !fit.out, `at ${width}: ${JSON.stringify(fit)}`)
    }
    await send('Emulation.clearDeviceMetricsOverride', {}, session)

    if (ffmpeg) {
      // Headless Chrome has no file explorer, so in its place is a real folder of the browser's own, which is written to in the same way. What the
      // explorer needs is looked at: that it was asked for while the press still counted.
      await evaluate(`(() => {
        window.asked = []
        window.showDirectoryPicker = async options => {
          window.asked.push({ ...options, pressed: navigator.userActivation.isActive })
          return (await navigator.storage.getDirectory()).getDirectoryHandle('Mixes', { create: true })
        }
      })()`)
      const inFolder = () => evaluate(`(async () => {
        const names = []
        for await (const name of (await (await navigator.storage.getDirectory()).getDirectoryHandle('Mixes')).keys()) names.push(name)
        return names.sort()
      })()`)
      const fetched = async name => {
        const text = await evaluate(`(async () => {
          const file = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('Mixes')).getFileHandle('${name}')).getFile()
          return new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(file) })
        })()`)
        await writeFile(join(folder, name), Buffer.from(text, 'base64'))
        const { streams, format } = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,nb_frames', '-show_entries', 'format=duration', '-of', 'json', join(folder, name)], { encoding: 'utf8' }).stdout)
        return { streams, seconds: Number(format.duration) }
      }
      await waitFor('the Export button', () => shown('#visuals-export'))
      assert.equal(await shown('#visuals-note'), false)
      await evaluate(`(() => { const s = document.querySelector('#visuals-shape'); s.value = 'upright'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      const box = await waitFor('an upright picture', () => evaluate(`(() => {
        const c = document.querySelector('#visuals-canvas'), at = c.getBoundingClientRect(), all = document.querySelector('#visuals').getBoundingClientRect()
        return c.height > c.width && { drawn: c.width / c.height, seen: at.width / at.height, top: all.top }
      })()`))
      assert.ok(Math.abs(box.seen - box.drawn) < 0.02 && box.top >= 0, `upright and all on the screen: ${JSON.stringify(box)}`)
      if (process.argv[2]) await snap(process.argv[2].replace(/(\.png)?$/, '-upright.png'))
      const words = () => evaluate('document.querySelector("#visuals-status").textContent')
      await click('#visuals-export')
      await waitFor('it to be drawing', async () => /^Drawing/.test(await words()))
      await click('#visuals-cancel')
      await waitFor('it to stop', async () => /^Export cancelled\. .*\.wav is in Mixes\.$/.test(await words()))
      assert.deepEqual(await inFolder(), ['jiggy-liquid-upright.wav'], 'the WAV stays, and nothing of the video')
      await waitFor('the video', async () => {
        if (await shown('#visuals-export') && !/^Saved/.test(await words())) await click('#visuals-export')
        return /^Saved/.test(await words())
      }, 60000)
      const files = await inFolder()
      // The server may still have been stopping the first when the second was asked for, and each try saves its WAV.
      const name = files.find(f => f.endsWith('.mp4')).slice(0, -4)
      assert.ok(name !== 'jiggy-liquid-upright' && files.includes(`${name}.wav`), `beside the first and not over it: ${files.join(', ')}`)
      assert.ok((await evaluate('window.asked')).every(ask => ask.pressed && ask.mode === 'readwrite'), 'the explorer is asked for while the press counts')
      const video = await fetched(`${name}.mp4`)
      const mix = await fetched(`${name}.wav`)
      assert.deepEqual(video.streams.map(s => s.codec_name), ['h264', 'aac'])
      assert.deepEqual([video.streams[0].width, video.streams[0].height], [1080, 1920])
      assert.match(mix.streams[0].codec_name, /^pcm_/)
      assert.ok(video.seconds >= 8 && Math.abs(video.seconds - mix.seconds) < 0.2, `both as long as the piece: ${video.seconds}, ${mix.seconds}`)
      if (process.argv[2]) await snap(process.argv[2].replace(/(\.png)?$/, '-saved.png'))
      console.log(`${name}: a video of ${video.streams[0].nb_frames} frames and a WAV, ${mix.seconds.toFixed(1)} seconds, saved to a folder after one was cancelled`)
    } else console.log('No FFmpeg here, so no video was tried')

    assert.equal(await evaluate('window.__jigdaw.dispatcher.revision'), revision + 1, 'nothing here is an edit')
    await evaluate('document.querySelector("#visuals-look").focus()')
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session)
    assert.equal(await shown('#visuals'), false)
    assert.equal(await evaluate('document.activeElement.id'), 'visuals-open')
    const after = await picture()
    await new Promise(resolve => setTimeout(resolve, 200))
    assert.equal((await picture()).hash, after.hash, 'nothing is drawn while it is closed')

    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, session)
    await open()
    assert.equal(await evaluate('document.querySelector("#visuals-look").value'), 'drift')
    console.log('Escape closed it and stopped the drawing, and less movement begins with the calm look')

    // The simple page has the same window, and it opens from a button a finger can press.
    await send('Emulation.setEmulatedMedia', { features: [] }, session)
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true }, session)
    await send('Page.navigate', { url: `${base}/simple.html` }, session)
    await waitFor('the tunes', () => evaluate('document.querySelectorAll(".tunes button").length > 0'))
    assert.equal(await shown('#visuals'), false)
    await click('.tunes button')
    await waitFor('the piece', () => evaluate('/is ready/.test(document.querySelector("#status").textContent)'), 60000)
    await click('#play')
    await evaluate('document.querySelector("#visuals-open").scrollIntoView({ block: "center" })')
    const button = await evaluate(`(() => { const b = document.querySelector('#visuals-open').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, high: b.height } })()`)
    assert.ok(button.high >= 44)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: button.x, y: button.y, button: 'left', clickCount: 1 }, session)
    await waitFor('a picture on the simple page', async () => await shown('#visuals') && (await picture()).mean > 5)
    const phone = await evaluate('({ page: document.documentElement.scrollWidth, window: innerWidth, right: document.querySelector("#visuals").getBoundingClientRect().right })')
    assert.ok(phone.page <= phone.window && phone.right <= phone.window, JSON.stringify(phone))
    if (process.argv[2]) await snap(process.argv[2].replace(/(\.png)?$/, '-simple.png'))
    await click('#visuals-close')
    assert.equal(await evaluate('document.activeElement.id'), 'visuals-open')
    console.log('The simple page has it too, on a phone')
    return { code: 0, lines: ['The visuals move with the music and make a video'] }
  }, { desktop: true, flags: ['--window-size=1280,800'] })
  for (const line of result.lines) console.log(line)
  process.exitCode = result.code
} finally {
  await rm(folder, { recursive: true, force: true })
}

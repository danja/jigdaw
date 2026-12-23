// tests/bin/render-video.test.js
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { encodeWav } from '../../src/host/Wav.js'
import { renderVideo } from '../../bin/render-video.js'

const root = resolve(import.meta.dirname, '../..')
const cover = join(root, 'web/icons/icon-192.png')
const toolsAvailable = ['ffmpeg', 'ffprobe'].every(tool => spawnSync(tool, ['-version']).status === 0)

it('rejects a non-image argument before starting FFmpeg', async () => {
  await expect(renderVideo({ wav: 'mix.wav', image: 'movie.mp4', output: 'out.mp4' })).rejects.toThrow(/PNG or JPEG/)
})

it.skipIf(!toolsAvailable)('writes a playable fast-start MP4 and leaves existing files intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jiggy video '))
  try {
    const wav = join(dir, 'mix with spaces.wav')
    const output = join(dir, 'video with spaces.mp4')
    const tone = Float32Array.from({ length: 48000 }, (_, index) => 0.1 * Math.sin(index * Math.PI / 24))
    await writeFile(wav, encodeWav([tone, tone], 48000))
    const command = spawnSync(process.execPath, [join(root, 'bin/render-video.js'), wav, cover, output], {
      encoding: 'utf8', timeout: 10000
    })
    expect(command.status, command.stderr).toBe(0)
    const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output], { encoding: 'utf8' }))
    const video = info.streams.find(stream => stream.codec_type === 'video')
    const audio = info.streams.find(stream => stream.codec_type === 'audio')
    expect(video).toMatchObject({ codec_name: 'h264', width: 1920, height: 1080, pix_fmt: 'yuv420p', r_frame_rate: '30/1' })
    expect(audio).toMatchObject({ codec_name: 'aac', channels: 2, sample_rate: '48000' })
    expect(Math.abs(Number(info.format.duration) - 1)).toBeLessThan(0.15)
    const encoded = await readFile(output)
    expect(encoded.indexOf('moov')).toBeLessThan(encoded.indexOf('mdat'))
    await expect(renderVideo({ wav, image: cover, output })).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await readFile(output)).toEqual(encoded)
    expect((await readdir(dir)).sort()).toEqual(['mix with spaces.wav', 'video with spaces.mp4'])
  } finally { await rm(dir, { recursive: true, force: true }) }
}, 20000)

it('wants a picture or a look, not both and not neither, and a look there is', async () => {
  const paths = { wav: 'mix.wav', output: 'out.mp4' }
  await expect(renderVideo(paths)).rejects.toThrow(/^Usage/)
  await expect(renderVideo({ ...paths, image: 'a.png', look: 'tunnel' })).rejects.toThrow(/^Usage/)
  await expect(renderVideo({ ...paths, look: 'plaid' })).rejects.toThrow(/no look called plaid. Choose medley, tunnel/)
  await expect(renderVideo({ ...paths, look: 'tunnel', seed: 1.5 })).rejects.toThrow(/whole number/)
  await expect(renderVideo({ ...paths, look: 'tunnel', shape: 'round' })).rejects.toThrow(/no shape called round. Choose wide, square, upright/)
})

it.skipIf(!toolsAvailable)('draws a look for as long as the mix, moving, the same again for the same seed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jiggy look '))
  try {
    const wav = join(dir, 'mix.wav')
    const tone = Float32Array.from({ length: 72000 }, (_, i) => 0.5 * Math.sin(i * Math.PI / 240) * (i % 24000 < 8000 ? 1 : 0.2))
    await writeFile(wav, encodeWav([tone, tone], 48000))
    const [one, two] = ['one.mp4', 'two.mp4'].map(name => join(dir, name))
    const command = spawnSync(process.execPath, [join(root, 'bin/render-video.js'), wav, '--look', 'tunnel', '--seed', '7', one], { encoding: 'utf8', timeout: 30000 })
    expect(command.status, command.stderr).toBe(0)
    expect(command.stderr).toBe('')
    const said = []
    await renderVideo({ wav, look: 'tunnel', seed: 7, output: two, onProgress: seconds => said.push(seconds) })
    expect(said.length).toBeGreaterThan(0)
    const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', one], { encoding: 'utf8' }))
    expect(info.streams[0]).toMatchObject({ codec_name: 'h264', width: 1920, height: 1080, pix_fmt: 'yuv420p', r_frame_rate: '30/1', nb_frames: '45' })
    expect(info.streams[1]).toMatchObject({ codec_name: 'aac', sample_rate: '48000' })
    const frames = path => execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-an', '-f', 'framemd5', '-'], { encoding: 'utf8' }).split('\n').filter(l => /^0/.test(l)).map(l => l.split(',').at(-1).trim())
    expect(frames(one)).toEqual(frames(two))
    expect(new Set(frames(one)).size).toBeGreaterThan(40)
  } finally { await rm(dir, { recursive: true, force: true }) }
}, 60000)

it.skipIf(!toolsAvailable)('makes a square and an upright one, from a look or a picture', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jiggy shape '))
  try {
    const wav = join(dir, 'mix.wav')
    await writeFile(wav, encodeWav([new Float32Array(24000).fill(0.1)], 48000))
    for (const [name, args, size] of [['look.mp4', ['--look', 'coral', '--shape', 'upright'], '1080x1920'], ['still.mp4', [cover, '--shape', 'square'], '1080x1080']]) {
      const output = join(dir, name)
      const command = spawnSync(process.execPath, [join(root, 'bin/render-video.js'), wav, ...args, output], { encoding: 'utf8', timeout: 30000 })
      expect(command.status, command.stderr).toBe(0)
      expect(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', output], { encoding: 'utf8' }).trim()).toBe(size)
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
}, 60000)

it.skipIf(!toolsAvailable)('stops drawing when it is cancelled, and leaves nothing behind', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jiggy look '))
  try {
    const wav = join(dir, 'mix.wav')
    await writeFile(wav, encodeWav([new Float32Array(48000 * 60).fill(0.1)], 48000))
    const controller = new AbortController()
    const making = renderVideo({ wav, look: 'drift', output: join(dir, 'out.mp4'), signal: controller.signal, onProgress: () => controller.abort() })
    await expect(making).rejects.toMatchObject({ name: 'AbortError' })
    expect(await readdir(dir)).toEqual(['mix.wav'])
  } finally { await rm(dir, { recursive: true, force: true }) }
}, 30000)

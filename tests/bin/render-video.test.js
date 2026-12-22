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

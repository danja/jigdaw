// src/host/RenderVideo.js
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

/** Encode a still-image video locally. Publish the destination only after FFmpeg succeeds. */
export async function renderVideo ({ wav, image, output, signal, onProgress } = {}) {
  if (!wav || !image || !output) throw new Error('Usage: node bin/render-video.js MIX.wav COVER.png OUTPUT.mp4')
  const [mixPath, imagePath, destination] = [wav, image, output].map(path => resolve(path))
  if (extname(mixPath).toLowerCase() !== '.wav') throw new Error('Choose a WAV mix')
  if (!['.png', '.jpg', '.jpeg'].includes(extname(imagePath).toLowerCase())) throw new Error('Choose a PNG or JPEG still image')
  if (extname(destination).toLowerCase() !== '.mp4') throw new Error('Choose an output filename ending in .mp4')
  for (const path of [mixPath, imagePath]) {
    if (!(await stat(path)).isFile()) throw new Error(`Expected a regular file at ${path}`)
  }
  signal?.throwIfAborted()
  const work = await mkdtemp(join(dirname(destination), '.jiggy-video-'))
  const temporary = join(work, 'video.mp4')
  try {
    await encode(temporary, mixPath, imagePath, signal, onProgress)
    signal?.throwIfAborted()
    await copyFile(temporary, destination, constants.COPYFILE_EXCL)
    return destination
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

function encode (output, wav, image, signal, onProgress) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    ...(onProgress ? ['-progress', 'pipe:1', '-nostats'] : []),
    '-protocol_whitelist', 'file', '-f', 'image2', '-pattern_type', 'none', '-loop', '1', '-framerate', '30', '-i', image,
    '-protocol_whitelist', 'file', '-f', 'wav', '-i', wav,
    '-map', '0:v:0', '-map', '1:a:0',
    '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1',
    '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-preset', 'fast', '-tune', 'stillimage',
    '-g', '15', '-bf', '2', '-flags', '+cgop', '-sc_threshold', '0',
    '-c:a', 'aac', '-profile:a', 'aac_low', '-ar', '48000', '-ac', '2', '-b:a', '384k',
    '-shortest', '-movflags', '+faststart', '-use_editlist', '0', output
  ]
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', onProgress ? 'pipe' : 'ignore', 'inherit'], signal, windowsHide: true })
    if (onProgress && child.stdout) {
      const progress = createInterface({ input: child.stdout })
      progress.on('line', line => {
        const match = /^out_time_us=(\d+)$/.exec(line)
        if (match) onProgress(Number(match[1]) / 1000000)
      })
    }
    let error
    child.on('error', reason => { error = reason })
    child.once('close', code => {
      if (error?.code === 'ENOENT') reject(new Error('Install FFmpeg with libx264 and put ffmpeg on PATH'))
      else if (error) reject(error)
      else if (code !== 0) reject(new Error(`FFmpeg failed (exit ${code})`))
      else resolve()
    })
  })
}

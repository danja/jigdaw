// src/host/RenderVideo.js
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setImmediate as breathe } from 'node:timers/promises'
import { decodeWav } from './Wav.js'
import { film } from '../visual/Film.js'
import { LOOKS } from '../visual/Looks.js'
import { SHAPES } from '../visual/Shapes.js'

export const USAGE = 'Usage: node bin/render-video.js MIX.wav COVER.png [--shape SHAPE] OUTPUT.mp4\n' +
  `       node bin/render-video.js MIX.wav --look ${Object.keys(LOOKS).join('|')} [--seed NUMBER] [--shape SHAPE] OUTPUT.mp4\n` +
  `SHAPE is ${Object.keys(SHAPES).join(', ')}`
const FPS = 30

/**
 * Make a video of a mix locally, with a still `image` or with a `look` that moves with the music (src/visual/). `seed` is a whole number that
 * gives a different picture for each, and the same one every time. `shape` is one of SHAPES. Publish the destination only after FFmpeg succeeds.
 */
export async function renderVideo ({ wav, image, look, seed = 1, shape = 'wide', output, signal, onProgress } = {}) {
  if (!wav || !output || Boolean(image) === Boolean(look)) throw new Error(USAGE)
  if (look && !Object.hasOwn(LOOKS, look)) throw new Error(`There is no look called ${look}. Choose ${Object.keys(LOOKS).join(', ')}`)
  if (!Object.hasOwn(SHAPES, shape)) throw new Error(`There is no shape called ${shape}. Choose ${Object.keys(SHAPES).join(', ')}`)
  if (!Number.isInteger(seed)) throw new Error('A seed is a whole number')
  const [mixPath, destination] = [wav, output].map(path => resolve(path))
  const imagePath = image ? resolve(image) : null
  if (extname(mixPath).toLowerCase() !== '.wav') throw new Error('Choose a WAV mix')
  if (image && !['.png', '.jpg', '.jpeg'].includes(extname(imagePath).toLowerCase())) throw new Error('Choose a PNG or JPEG still image')
  if (extname(destination).toLowerCase() !== '.mp4') throw new Error('Choose an output filename ending in .mp4')
  for (const path of [mixPath, ...(imagePath ? [imagePath] : [])]) {
    if (!(await stat(path)).isFile()) throw new Error(`Expected a regular file at ${path}`)
  }
  signal?.throwIfAborted()
  const work = await mkdtemp(join(dirname(destination), '.jiggy-video-'))
  const temporary = join(work, 'video.mp4')
  try {
    const [width, height] = SHAPES[shape].drawn
    const frames = look ? film(decodeWav(await readFile(mixPath)), { width, height, fps: FPS, look, seed }) : null
    await encode(temporary, mixPath, { imagePath, frames, shape }, signal, onProgress)
    signal?.throwIfAborted()
    await copyFile(temporary, destination, constants.COPYFILE_EXCL)
    return destination
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/** Hand each picture to FFmpeg as it wants it, letting anything else in this process have a turn between two. */
async function pour (frames, pipe) {
  for (const pixels of frames) {
    if (pipe.destroyed) return
    // Sent before the next is drawn, since it is drawn over this one. A pipe that has closed calls back too.
    await new Promise(resolve => pipe.write(pixels, resolve))
    await breathe()
  }
  pipe.end()
}

function encode (output, wav, { imagePath, frames, shape }, signal, onProgress) {
  const { drawn, made: [width, height] } = SHAPES[shape]
  const picture = frames
    ? ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-video_size', drawn.join('x'), '-framerate', String(FPS), '-i', 'pipe:0']
    : ['-protocol_whitelist', 'file', '-f', 'image2', '-pattern_type', 'none', '-loop', '1', '-framerate', '30', '-i', imagePath]
  // Moving pictures are held to a rate, so that a busy piece is not a file too large to send.
  const tuning = frames ? ['-crf', '21', '-maxrate', '8M', '-bufsize', '16M'] : ['-tune', 'stillimage']
  const args = [
    '-hide_banner', '-loglevel', 'error', ...(frames ? [] : ['-nostdin']),
    ...(onProgress ? ['-progress', 'pipe:1', '-nostats'] : []),
    ...picture,
    '-protocol_whitelist', 'file', '-f', 'wav', '-i', wav,
    '-map', '0:v:0', '-map', '1:a:0',
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-preset', 'fast', ...tuning,
    '-g', '15', '-bf', '2', '-flags', '+cgop', '-sc_threshold', '0',
    '-c:a', 'aac', '-profile:a', 'aac_low', '-ar', '48000', '-ac', '2', '-b:a', '384k',
    '-shortest', '-movflags', '+faststart', '-use_editlist', '0', output
  ]
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: [frames ? 'pipe' : 'ignore', onProgress ? 'pipe' : 'ignore', 'inherit'], signal, windowsHide: true })
    if (onProgress && child.stdout) {
      const progress = createInterface({ input: child.stdout })
      progress.on('line', line => {
        const match = /^out_time_us=(\d+)$/.exec(line)
        if (match) onProgress(Number(match[1]) / 1000000)
      })
    }
    let error
    child.on('error', reason => { error = reason })
    if (frames) {
      // FFmpeg stopping early closes the pipe, and says why by itself.
      child.stdin.on('error', () => {})
      pour(frames, child.stdin).catch(reason => { error ??= reason; child.kill() })
    }
    child.once('close', code => {
      if (error?.code === 'ENOENT') reject(new Error('Install FFmpeg with libx264 and put ffmpeg on PATH'))
      else if (error) reject(error)
      else if (code !== 0) reject(new Error(`FFmpeg failed (exit ${code})`))
      else resolve()
    })
  })
}

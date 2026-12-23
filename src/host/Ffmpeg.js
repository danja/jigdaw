// src/host/Ffmpeg.js
import { spawn } from 'node:child_process'
import { once } from 'node:events'

/** Whether there is an FFmpeg on PATH to make a video with (src/host/RenderVideo.js). */
export async function hasFfmpeg () {
  const child = spawn('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true })
  try { return (await once(child, 'close'))[0] === 0 } catch { return false }
}

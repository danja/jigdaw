// src/mcp/VideoService.js
import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { renderVideo } from '../host/RenderVideo.js'
import { LOOKS } from '../visual/Looks.js'
import { SHAPES } from '../visual/Shapes.js'
import { ok, failed } from './tools/Result.js'

// Use plain filenames on Windows and POSIX, with no path separators or drive syntax.
const validName = name => typeof name === 'string' && name.length > 0 && name.length <= 255 &&
  !/^[.\s]|[. ]$|[/\\:\x00-\x1f<>?*"|]/.test(name)

export function createVideoService (directory) {
  const root = realpathSync(directory)
  if (!statSync(root).isDirectory()) throw new Error('Choose a directory for video export')
  let latest
  let closed = false
  const running = () => latest && ['encoding', 'cancelling'].includes(latest.state)
  const snapshot = ({ id, state, seconds, output, error }) => ok({ jobId: id, state, encodedSeconds: seconds, output, ...(error ? { error } : {}) })
  const lookup = id => latest?.id === id && latest
  const jobId = { type: 'string' }

  return {
    tools: [
      {
        name: 'video_export',
        description: 'Start an MP4 export in the video folder explicitly enabled at launch. Supply a WAV, a new MP4 filename, and either `image`, PNG or JPEG artwork, or `look`, pictures that move with the music. `seed`, a whole number, gives a different picture of the same look. `shape` is wide (1920 by 1080) unless you say square (1080 by 1080) or upright (1080 by 1920). A look takes about half as long as the piece. Poll video_status or use video_cancel.',
        inputSchema: {
          type: 'object',
          properties: { wav: { type: 'string' }, image: { type: 'string' }, look: { type: 'string', enum: Object.keys(LOOKS) }, seed: { type: 'integer' }, shape: { type: 'string', enum: Object.keys(SHAPES) }, output: { type: 'string' } },
          required: ['wav', 'output']
        },
        async handler ({ wav, image, look, seed, shape, output } = {}) {
          if (closed) return failed('Video export is shutting down')
          if (running()) return failed('A video export is already running')
          if (Boolean(image) === Boolean(look)) return failed('Supply either image or look')
          if (look && !Object.hasOwn(LOOKS, look)) return failed(`look is one of ${Object.keys(LOOKS).join(', ')}`)
          if (seed !== undefined && !(look && Number.isInteger(seed))) return failed('seed is a whole number and goes with a look')
          if (shape !== undefined && !Object.hasOwn(SHAPES, shape)) return failed(`shape is one of ${Object.keys(SHAPES).join(', ')}`)
          const files = image ? [wav, image] : [wav]
          if (![...files, output].every(validName)) return failed('Supply plain filenames in the configured video folder')
          if (!/\.wav$/i.test(wav) || (image && !/\.(png|jpe?g)$/i.test(image)) || !/\.mp4$/i.test(output)) {
            return failed('Supply a WAV mix, PNG or JPEG artwork, and an MP4 output name')
          }
          const job = { id: randomUUID(), state: 'encoding', seconds: 0, output, controller: new AbortController() }
          latest = job
          const { signal } = job.controller
          job.finished = (async () => {
            for (const name of files) {
              const info = await lstat(join(root, name))
              if (!info.isFile()) throw new Error(`Choose a regular file for ${name}`)
            }
            await renderVideo({
              wav: join(root, wav), ...(image ? { image: join(root, image) } : { look, ...(seed === undefined ? {} : { seed }) }), ...(shape ? { shape } : {}), output: join(root, output), signal,
              onProgress: seconds => { job.seconds = Math.max(job.seconds, seconds) }
            })
            job.state = 'complete'
          })().catch(error => {
            job.state = signal.aborted ? 'cancelled' : 'failed'
            if (!signal.aborted) job.error = error.code === 'EEXIST' ? 'The output file already exists' : error.message
          })
          return snapshot(job)
        }
      },
      {
        name: 'video_status',
        description: 'Check the latest video export job, including encode progress in seconds and the output filename.',
        inputSchema: { type: 'object', properties: { jobId }, required: ['jobId'] },
        handler ({ jobId } = {}) {
          const job = lookup(jobId)
          return job ? snapshot(job) : failed('Unknown video export job')
        }
      },
      {
        name: 'video_cancel',
        description: 'Cancel the current video export. Check video_status until the job reports its final state.',
        inputSchema: { type: 'object', properties: { jobId }, required: ['jobId'] },
        handler ({ jobId } = {}) {
          const job = lookup(jobId)
          if (!job) return failed('Unknown video export job')
          if (job.state === 'encoding') {
            job.state = 'cancelling'
            job.controller.abort()
          }
          return snapshot(job)
        }
      }
    ],
    async close () {
      closed = true
      latest?.controller.abort()
      await latest?.finished
    }
  }
}

// src/mcp/VideoService.js
import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { renderVideo } from '../host/RenderVideo.js'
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
        description: 'Start a still-image MP4 export in the video folder explicitly enabled at launch. Supply a WAV, PNG or JPEG artwork, and a new MP4 filename. Poll video_status or use video_cancel.',
        inputSchema: {
          type: 'object',
          properties: { wav: { type: 'string' }, image: { type: 'string' }, output: { type: 'string' } },
          required: ['wav', 'image', 'output']
        },
        async handler ({ wav, image, output } = {}) {
          if (closed) return failed('Video export is shutting down')
          if (running()) return failed('A video export is already running')
          if (![wav, image, output].every(validName)) return failed('Supply plain filenames in the configured video folder')
          if (!/\.wav$/i.test(wav) || !/\.(png|jpe?g)$/i.test(image) || !/\.mp4$/i.test(output)) {
            return failed('Supply a WAV mix, PNG or JPEG artwork, and an MP4 output name')
          }
          const job = { id: randomUUID(), state: 'encoding', seconds: 0, output, controller: new AbortController() }
          latest = job
          const { signal } = job.controller
          job.finished = (async () => {
            for (const name of [wav, image]) {
              const info = await lstat(join(root, name))
              if (!info.isFile()) throw new Error(`Choose a regular file for ${name}`)
            }
            await renderVideo({
              wav: join(root, wav), image: join(root, image), output: join(root, output), signal,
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

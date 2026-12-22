// tests/mcp/VideoService.test.js
import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createBridge } from '../../src/mcp/BridgeServer.js'
import { encodeWav } from '../../src/host/Wav.js'
import { waitFor } from '../../bin/chrome-session.js'

const available = spawnSync('ffmpeg', ['-version']).status === 0
const cover = resolve(import.meta.dirname, '../../web/icons/icon-192.png')

it.skipIf(!available)('exports a video through MCP, reports progress and cancels work before publishing', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'jiggy-video-mcp-'))
  const bridge = createBridge({ callTimeoutMs: 2000, videoDirectory: directory })
  const client = new Client({ name: 'video MCP test', version: '1' })
  try {
    const port = await bridge.listen(0)
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
    const { tools } = await client.listTools()
    expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['video_export', 'video_status', 'video_cancel']))
    const oneSecond = new Float32Array(48000).fill(0.01)
    await writeFile(join(directory, 'mix.wav'), encodeWav([oneSecond, oneSecond], 48000))
    await writeFile(join(directory, 'cover.png'), await readFile(cover))
    const args = { wav: 'mix.wav', image: 'cover.png', output: 'finished.mp4' }
    async function call (name, args, fails = false) {
      const reply = await client.callTool({ name, arguments: args })
      expect(reply.isError).toBe(fails)
      return JSON.parse(reply.content[0].text)
    }
    await call('video_export', { ...args, wav: '../mix.wav' }, true)
    const { jobId } = await call('video_export', args)
    const complete = await waitFor('video completion', async () => {
      const value = await call('video_status', { jobId })
      return value.state !== 'encoding' && value
    }, 10000)
    expect(complete).toMatchObject({ state: 'complete', output: 'finished.mp4' })
    expect(complete.encodedSeconds).toBeGreaterThan(0.8)
    expect((await readFile(join(directory, 'finished.mp4'))).toString('ascii', 4, 8)).toBe('ftyp')

    const long = new Float32Array(48000 * 45)
    await writeFile(join(directory, 'long.wav'), encodeWav([long, long], 48000))
    const second = await call('video_export', { ...args, wav: 'long.wav', output: 'cancelled.mp4' })
    expect((await call('video_cancel', { jobId: second.jobId })).state).toBe('cancelling')
    await waitFor('video cancellation', async () => {
      return (await call('video_status', { jobId: second.jobId })).state === 'cancelled'
    }, 10000)
    expect((await readdir(directory)).sort()).toEqual(['cover.png', 'finished.mp4', 'long.wav', 'mix.wav'])
  } finally {
    await client.close()
    await bridge.close()
    await rm(directory, { recursive: true, force: true })
  }
}, 25000)

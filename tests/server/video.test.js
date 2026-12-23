// tests/server/video.test.js
//
// Who makes videos. `npm run serve` on a person's own computer does, and the public site must not: it is minutes of work for whoever sends
// the request. Both are bin/serve.js, so what tells them apart is what each is started with, and that is read from the files that say so.
import { describe, it, expect } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { VIDEO_PATH } from '../../src/visual/VideoPath.js'

const root = resolve(import.meta.dirname, '../..')
const read = path => readFileSync(resolve(root, path), 'utf8')
const COMMANDS = {
  person: JSON.parse(read('package.json')).scripts.serve.split(' '),
  site: read('deploy/jigdaw.service').match(/^ExecStart=(.*)$/m)[1].split(' ')
}

/** Start the server as `command` does, and ask it whether it makes videos. */
async function answer (command, env = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000)
  const server = spawn(process.execPath, command.slice(1), { cwd: root, env: { ...process.env, ...env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] })
  try {
    for await (const chunk of server.stdout) if (String(chunk).includes('jigdaw server on')) break
    const response = await fetch(`http://127.0.0.1:${port}${VIDEO_PATH}`, { headers: { 'sec-fetch-site': 'same-origin' } })
    return response.ok ? await response.json() : response.status
  } finally {
    const gone = once(server, 'exit')
    server.kill()
    await gone
  }
}

describe('a server that makes videos', () => {
  it.runIf(spawnSync('ffmpeg', ['-version']).status === 0)('is the one a person starts', async () => {
    expect(await answer(COMMANDS.person)).toEqual({ makesVideo: true })
  })

  it('is not the public site', async () => {
    expect(COMMANDS.site.at(-1)).toBe('bin/serve.js')
    expect(await answer(COMMANDS.site)).toBe(404)
  })

  it('does not say it is one where there is no FFmpeg', async () => {
    expect(await answer(COMMANDS.person, { PATH: '/nowhere' })).toBe(404)
  })

  it('refuses a flag it does not know, rather than start without what was asked', () => {
    const run = spawnSync(process.execPath, ['bin/serve.js', '--vidoe'], { cwd: root, encoding: 'utf8', timeout: 5000 })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('Not known: --vidoe')
  })
})

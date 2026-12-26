// tests/bin/package-app.test.js
//
// bin/package-app.js stages the app on its own. A copy list can be wrong in two directions, a file left out that the page asks for and
// a file put in that is not the app, so this starts the server from the staged folder, with nothing else of the repository beside it,
// and asks for what the page asks for.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { resolve, join } from 'node:path'
import { existsSync, readdirSync, readFileSync, symlinkSync, statSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { stage, pluginFiles } from '../../bin/package-app.js'
import { freePort, waitFor } from '../../bin/chrome-session.js'

const root = resolve(import.meta.dirname, '../..')
const has = (out, path) => existsSync(join(out, path))

describe('the staged app', () => {
  let out
  let work
  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), 'jigdaw-app-'))
    out = join(work, 'jiggy')
    stage(out)
  })
  afterAll(async () => { await rm(work, { recursive: true, force: true }) })

  it('holds the page, its three entry points and the server', () => {
    for (const path of ['web/index.html', 'web/simple.html', 'web/reel.html', 'web/app.bundle.js', 'web/sw.js', 'bin/serve.js', 'bin/render-video.js', 'package.json', 'README.txt', 'LICENSE']) {
      expect(has(out, path), path).toBe(true)
    }
  })

  it('ships only the MCP song guide from docs', () => {
    expect(readdirSync(join(out, 'docs'))).toEqual(['song-rdf.md'])
  })

  it('leaves out the gallery, source maps, tests, plugin sources and build output', () => {
    for (const path of ['web/gallery.html', 'web/gallery', 'web/app.bundle.js.map', 'tests', 'TODO.md', 'plugins/monochord/monochord.cpp', 'plugins/monochord/build', 'plugins/pulse/target', 'plugins/pulse/src', 'plugins/quartet/build.sh', '.git']) {
      expect(has(out, path), path).toBe(false)
    }
  })

  it('holds every file each plugin profile names, and no more of a plugin than that', () => {
    const dirs = readdirSync(join(root, 'plugins'), { withFileTypes: true }).filter(e => e.isDirectory() && existsSync(join(root, 'plugins', e.name, 'profile.ttl')))
    expect(dirs.length).toBeGreaterThan(30)
    for (const { name } of dirs) {
      const wanted = pluginFiles(join(root, 'plugins', name)).map(f => resolve(join(root, 'plugins', name), f))
      for (const file of wanted) expect(existsSync(file.replace(root, out)), file).toBe(true)
    }
    // Quartet names its processor, module and skin, and its sources, build script and build output are not staged.
    expect(readdirSync(join(out, 'plugins/quartet')).sort()).toEqual(['profile.ttl', 'quartet-processor.js', 'quartet.wasm', 'skin'])
    expect(readdirSync(join(out, 'plugins/quartet/skin'))).toEqual(['skin.html'])
  })

  it('refuses to stage when a profile names a file the tree does not hold', async () => {
    const { cpSync, writeFileSync, rmSync, mkdirSync } = await import('node:fs')
    const fake = join(work, 'repository')
    mkdirSync(join(fake, 'plugins/gone'), { recursive: true })
    for (const dir of ['web', 'src', 'vocabs', 'examples', 'bin']) cpSync(join(root, dir), join(fake, dir), { recursive: true })
    for (const file of ['package.json', 'LICENSE']) cpSync(join(root, file), join(fake, file))
    writeFileSync(join(fake, 'plugins/index.json'), '[]')
    writeFileSync(join(fake, 'plugins/gone/profile.ttl'), '<#m> <http://purl.org/stuff/jigdaw/location> <x> .\n@prefix jig: <http://purl.org/stuff/jigdaw/> .\n<#m> jig:location <missing.wasm> .\n')
    expect(() => stage(join(work, 'refused'), { repository: fake })).toThrow(/missing\.wasm/)
    rmSync(fake, { recursive: true, force: true })
  })

  describe('run from the staged folder', () => {
    let server
    let base
    beforeAll(async () => {
      // The server's own dependencies come from the repository: the zip leaves them to npm install.
      symlinkSync(join(root, 'node_modules'), join(out, 'node_modules'))
      const port = 20000 + Math.floor(Math.random() * 20000)
      base = `http://127.0.0.1:${port}`
      server = spawn(process.execPath, ['bin/desktop.js', '--no-open'], {
        cwd: out, env: { ...process.env, PORT: String(port) }, stdio: 'ignore'
      })
      for (let i = 0; i < 50; i++) {
        if (await fetch(base + '/_jiggy/desktop').then(r => r.ok, () => false)) return
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      throw new Error('the staged server did not start')
    })
    afterAll(async () => {
      if (!server || server.exitCode !== null || server.signalCode !== null) return
      const exited = once(server, 'exit')
      server.kill()
      await exited
      await expect(fetch(base, { signal: AbortSignal.timeout(1000) })).rejects.toThrow()
    })

    it('reuses the running instance and leaves the bridge opt-in', async () => {
      const readiness = await fetch(base + '/_jiggy/desktop').then(r => r.json())
      expect(readiness).toEqual({ app: 'jiggy-desktop', ready: true, bridge: false, freesound: false, video: false })
      const second = spawnSync(process.execPath, ['bin/desktop.js', '--no-open'], {
        cwd: out, env: { ...process.env, PORT: new URL(base).port }, encoding: 'utf8', timeout: 5000
      })
      expect(second.status, second.stderr).toBe(0)
      expect(second.stdout.trim()).toBe(base + '/?studio')
      expect(server.exitCode).toBeNull()
      const needsBridge = spawnSync(process.execPath, ['bin/desktop.js', '--no-open', '--bridge'], {
        cwd: out, env: { ...process.env, PORT: new URL(base).port }, encoding: 'utf8', timeout: 5000
      })
      expect(needsBridge.status).toBe(1)
      expect(needsBridge.stderr).toMatch(/Stop the running Jiggy launcher/)
    })

    it('serves the page, and every file the service worker precaches', async () => {
      const list = readFileSync(join(out, 'web/precache.js'), 'utf8')
      const paths = [...list.matchAll(/"path": "([^"]+)"/g)].map(m => m[1])
      expect(paths.length).toBeGreaterThan(20)
      for (const path of paths) {
        const response = await fetch(new URL(path, `${base}/`))
        expect(response.status, path).toBe(200)
      }
    })

    it('serves the catalogue, and the files of a plugin it lists', async () => {
      const found = await (await fetch(`${base}/catalogue/search?q=quartet&limit=5`)).json()
      expect(found.results.map(r => r.label)).toContain('Quartet')
      for (const file of ['profile.ttl', 'quartet.wasm', 'quartet-processor.js']) {
        expect((await fetch(`${base}/plugins/quartet/${file}`)).status, file).toBe(200)
      }
    })

    it('serves the modules the page imports from src, and the shapes it validates with', async () => {
      for (const path of ['src/engine/capture-processor.js', 'src/host/ForeignSupport.js', 'vocabs/shapes.ttl']) {
        expect((await fetch(`${base}/${path}`)).status, path).toBe(200)
      }
    })

    it.each([false, true])('starts and closes the HTTP bridge with Freesound enabled = %s', async freesound => {
      const port = await freePort()
      const bridgePort = await freePort()
      const configPath = join(out, 'web/host.json')
      const original = readFileSync(configPath, 'utf8')
      await writeFile(configPath, JSON.stringify({ ...JSON.parse(original), bridgePort }))
      const launcher = spawn(process.execPath, ['bin/desktop.js', '--no-open', '--bridge', ...(freesound ? ['--freesound', '--video'] : [])], {
        cwd: out, env: {
          ...process.env, PORT: String(port), JIGGY_FREESOUND_MCP_URL: 'http://127.0.0.1:8000/mcp', JIGGY_VIDEO_DIR: work
        }, stdio: 'ignore'
      })
      const exited = once(launcher, 'exit')
      const mcp = `http://127.0.0.1:${bridgePort}/mcp`
      try {
        await waitFor('desktop with bridge', async () => {
          const response = await fetch(`http://127.0.0.1:${port}/_jiggy/desktop`)
          return response.ok && (await response.json()).bridge
        }, 3000)
        const rpc = await fetch(mcp, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
        })
        expect(rpc.status).toBe(200)
        const { tools } = (await rpc.json()).result
        expect(tools.some(tool => tool.name === 'audio_compare')).toBe(true)
        for (const name of ['freesound_search', 'freesound_preview', 'freesound_import', 'video_export', 'video_status', 'video_cancel']) {
          expect(tools.some(tool => tool.name === name), name).toBe(freesound)
        }
      } finally {
        launcher.kill()
        await exited
        await writeFile(configPath, original)
      }
      await expect(fetch(mcp, { signal: AbortSignal.timeout(1000) })).rejects.toThrow()
    })
  })
})

describe('the command', () => {
  it('writes a zip with the app at its root, and says how big it is', async () => {
    const work = await mkdtemp(join(tmpdir(), 'jigdaw-zip-'))
    const zip = join(work, 'jiggy.zip')
    const made = spawnSync('node', [resolve(root, 'bin/package-app.js'), '--out', join(work, 'jiggy'), '--zip', zip], { cwd: root, encoding: 'utf8', timeout: 120000 })
    expect(made.status, made.stderr).toBe(0)
    expect(made.stdout).toMatch(/MB/)
    expect(statSync(zip).size).toBeGreaterThan(1e6)
    const listing = spawnSync('unzip', ['-l', zip], { encoding: 'utf8' }).stdout
    expect(listing).toMatch(/ web\/index\.html/)
    expect(listing).toMatch(/ bin\/serve\.js/)
    expect(listing).not.toMatch(/ \.\//)
    await rm(work, { recursive: true, force: true })
  })
})

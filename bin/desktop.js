// bin/desktop.js
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, access } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { readHostConfig } from '../src/host/HostConfig.js'
import { createAppServer } from './serve.js'
import { createVideoRoute } from '../src/host/VideoRoute.js'
import { startFreesound } from './desktop-freesound.js'

const args = new Set(process.argv.slice(2))
const bridgeRequested = args.delete('--bridge')
const freesoundRequested = args.delete('--freesound')
const noOpen = args.delete('--no-open')
const pairRequested = args.delete('--pair')
const videoRequested = args.delete('--video')
if (args.size || ((freesoundRequested || pairRequested || videoRequested) && !bridgeRequested)) {
  throw new Error('Usage: node bin/desktop.js [--bridge [--freesound] [--video] [--pair]] [--no-open]')
}
const freesoundEndpoint = freesoundRequested ? process.env.JIGGY_FREESOUND_MCP_URL || null : null
const videoDirectory = videoRequested ? process.env.JIGGY_VIDEO_DIR : null
if (videoRequested && !videoDirectory) throw new Error('Set JIGGY_VIDEO_DIR to the local video folder when using --video')
const port = Number(process.env.PORT ?? 8748)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535')
const base = new URL(`http://127.0.0.1:${port}/`)
const appUrl = new URL('?studio', base)
const status = { app: 'jiggy-desktop', ready: false, bridge: false, freesound: false, video: false, makesVideo: false }

async function showStudio (token) {
  console.log(appUrl.href)
  if (noOpen) return
  const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const prefix = process.platform === 'win32' ? ['url.dll,FileProtocolHandler'] : []
  const opened = new URL(appUrl)
  if (token) opened.hash = new URLSearchParams({ pair: token }).toString()
  const browser = spawn(command, [...prefix, opened.href], { detached: true, stdio: 'ignore' })
  try {
    await once(browser, 'spawn')
    browser.unref()
  } catch (error) {
    console.error(`Open the studio URL above. Browser launcher: ${error.message}`)
  }
}

async function hasFfmpeg () {
  const child = spawn('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true })
  try { return (await once(child, 'close'))[0] === 0 } catch { return false }
}

async function useRunningInstance () {
  const endpoint = new URL('_jiggy/desktop', base)
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(500) })
    if (![200, 503].includes(response.status)) break
    const running = await response.json().catch(() => null)
    if (running?.app !== status.app) break
    if (running.ready) {
      if (bridgeRequested && !running.bridge) throw new Error('Stop the running Jiggy launcher before restarting with --bridge')
      if (bridgeRequested && Boolean(running.freesound) !== freesoundRequested) {
        throw new Error('Stop the running Jiggy launcher before changing Freesound access')
      }
      if (bridgeRequested && Boolean(running.video) !== videoRequested) {
        throw new Error('Stop the running Jiggy launcher before changing video export access')
      }
      await showStudio()
      return
    }
    await delay(100)
  }
  throw new Error(`Port ${port} is occupied. Choose another PORT or stop the process using it.`)
}

async function launch () {
  await access(new URL('../web/index.html', import.meta.url))
  // The page offers to make a video where there is an FFmpeg to make it with.
  status.makesVideo = await hasFfmpeg()
  const videoRoute = status.makesVideo ? createVideoRoute() : undefined
  const server = createAppServer({ desktopStatus: () => status, videoRoute })
  try {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
    await useRunningInstance()
    return
  }

  let bridge
  let sidecar
  const startup = new AbortController()
  async function stop () {
    status.ready = false
    startup.abort()
    const closed = new Promise(resolve => server.close(resolve))
    server.closeAllConnections()
    await Promise.all([closed, bridge?.close(), sidecar?.close(), videoRoute?.close()])
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    if (bridgeRequested) {
      const { createBridge, MCP_PATH } = await import('../src/mcp/BridgeServer.js')
      const config = readHostConfig(JSON.parse(await readFile(new URL('../web/host.json', import.meta.url), 'utf8')))
      if (freesoundRequested && !freesoundEndpoint) sidecar = await startFreesound(startup.signal)
      startup.signal.throwIfAborted()
      bridge = createBridge({ callTimeoutMs: config.bridgeCallTimeoutMs, freesoundEndpoint: freesoundEndpoint ?? sidecar?.endpoint, videoDirectory })
      const bridgePort = await bridge.listen(config.bridgePort)
      status.bridge = true
      status.freesound = freesoundRequested
      status.video = videoRequested
      console.log(`MCP endpoint http://127.0.0.1:${bridgePort}${MCP_PATH}`)
      console.log(`Agent bridge pairing token ${bridge.token}`)
    }
    status.ready = true
    await showStudio(pairRequested ? bridge?.token : undefined)
  } catch (error) {
    await stop()
    throw error
  }
}

try {
  await launch()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}

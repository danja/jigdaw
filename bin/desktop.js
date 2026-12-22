// bin/desktop.js
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, access } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { readHostConfig } from '../src/host/HostConfig.js'
import { createAppServer } from './serve.js'

const args = new Set(process.argv.slice(2))
const bridgeRequested = args.delete('--bridge')
const freesoundRequested = args.delete('--freesound')
const noOpen = args.delete('--no-open')
if (args.size || (freesoundRequested && !bridgeRequested)) throw new Error('Usage: node bin/desktop.js [--bridge [--freesound]] [--no-open]')
const freesoundEndpoint = freesoundRequested ? process.env.JIGGY_FREESOUND_MCP_URL : null
if (freesoundRequested && !freesoundEndpoint) throw new Error('Set JIGGY_FREESOUND_MCP_URL to use --freesound')
const port = Number(process.env.PORT ?? 8748)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535')
const base = new URL(`http://127.0.0.1:${port}/`)
const appUrl = new URL('?studio', base)
const status = { app: 'jiggy-desktop', ready: false, bridge: false, freesound: false }

async function showStudio () {
  console.log(appUrl.href)
  if (noOpen) return
  const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const prefix = process.platform === 'win32' ? ['url.dll,FileProtocolHandler'] : []
  const browser = spawn(command, [...prefix, appUrl.href], { detached: true, stdio: 'ignore' })
  try {
    await once(browser, 'spawn')
    browser.unref()
  } catch (error) {
    console.error(`Open the studio URL above. Browser launcher: ${error.message}`)
  }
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
      await showStudio()
      return
    }
    await delay(100)
  }
  throw new Error(`Port ${port} is occupied. Choose another PORT or stop the process using it.`)
}

async function launch () {
  await access(new URL('../web/index.html', import.meta.url))
  const server = createAppServer({ desktopStatus: () => status })
  try {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
    await useRunningInstance()
    return
  }

  let bridge
  async function stop () {
    status.ready = false
    const closed = new Promise(resolve => server.close(resolve))
    server.closeAllConnections()
    await Promise.all([closed, bridge?.close()])
  }
  try {
    if (bridgeRequested) {
      const { createBridge, MCP_PATH } = await import('../src/mcp/BridgeServer.js')
      const config = readHostConfig(JSON.parse(await readFile(new URL('../web/host.json', import.meta.url), 'utf8')))
      bridge = createBridge({ callTimeoutMs: config.bridgeCallTimeoutMs, freesoundEndpoint })
      const bridgePort = await bridge.listen(config.bridgePort)
      status.bridge = true
      status.freesound = freesoundRequested
      console.log(`MCP endpoint http://127.0.0.1:${bridgePort}${MCP_PATH}`)
      console.log(`Agent bridge pairing token ${bridge.token}`)
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    status.ready = true
    await showStudio()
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

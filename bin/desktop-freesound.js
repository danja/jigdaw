// bin/desktop-freesound.js
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access } from 'node:fs/promises'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

async function localPort () {
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise(resolve => listener.close(resolve))
  return port
}

export async function startFreesound (signal) {
  const directory = process.env.JIGGY_FREESOUND_DIR
    ? resolve(process.env.JIGGY_FREESOUND_DIR)
    : fileURLToPath(new URL('../../freesound-mcp-server/', import.meta.url))
  const windows = process.platform === 'win32'
  const executable = resolve(directory, '.venv', windows ? 'Scripts/freesound-mcp.exe' : 'bin/freesound-mcp')
  try { await access(executable) } catch {
    throw new Error('Install the Freesound sidecar in ../freesound-mcp-server with uv sync, set JIGGY_FREESOUND_MCP_URL, or run ./jiggy --no-freesound')
  }
  signal.throwIfAborted()
  const port = await localPort()
  const origin = `http://127.0.0.1:${port}`
  let endpoint = origin + '/mcp'
  const child = spawn(executable, ['--transport', 'streamable-http', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: directory, stdio: 'ignore'
  })
  const exited = once(child, 'exit')
  async function close () {
    child.kill()
    await exited.catch(() => {})
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)])
  async function ready () {
    while (!deadline.aborted) {
      try {
        const response = await fetch(endpoint, { signal: deadline, redirect: 'manual' })
        await response.body?.cancel()
        if ([200, 400, 405, 406].includes(response.status)) return
        if ([307, 308].includes(response.status)) {
          const target = new URL(response.headers.get('location'), endpoint)
          if (target.href === origin + '/mcp/') endpoint = target.href
        }
      } catch { /* The process may still be starting. */ }
      await delay(100, undefined, { signal: deadline })
    }
    deadline.throwIfAborted()
  }
  try {
    await Promise.race([
      ready(),
      exited.then(([code]) => { throw new Error(`The Freesound sidecar exited during startup (code ${code})`) })
    ])
    return { endpoint, close }
  } catch (error) {
    await close()
    if (error.name === 'AbortError' && !signal.aborted) throw new Error('The Freesound sidecar did not respond within ten seconds')
    throw error
  }
}

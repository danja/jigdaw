// tests/mcp/FreesoundService.test.js
import { createServer } from 'node:http'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { createBridge } from '../../src/mcp/BridgeServer.js'
import { freesoundSearchTool } from '../../src/mcp/FreesoundService.js'

async function sidecar (answer) {
  const http = createServer(async (request, response) => {
    const server = new Server({ name: 'Freesound fixture', version: '1' }, { capabilities: { tools: {} } })
    server.setRequestHandler(CallToolRequestSchema, answer)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    response.on('close', () => { transport.close(); server.close() })
    await server.connect(transport)
    await transport.handleRequest(request, response)
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  return {
    endpoint: `http://127.0.0.1:${http.address().port}/mcp`,
    async close () {
      const closed = new Promise(resolve => http.close(resolve))
      http.closeAllConnections()
      await closed
    }
  }
}

describe('the optional Freesound MCP service', () => {
  it('uses the real bridge and forwards only the permitted search arguments', async () => {
    const seen = []
    const peer = await sidecar(request => {
      seen.push(request.params)
      const sound = {
        id: 19, name: 'Rain', uploader: 'recordist', duration_seconds: 1.5,
        license_url: 'https://creativecommons.org/licenses/by/4.0/',
        attribution: 'Rain by recordist',
        preview_urls: { 'preview-hq-ogg': 'https://cdn.freesound.org/previews/rain.ogg' }
      }
      const sounds = [sound, { ...sound, id: 20, license_url: 'https://creativecommons.org/licenses/by-nc/4.0/' }]
      return { content: [{ type: 'text', text: JSON.stringify({ sounds }) }] }
    })
    const bridge = createBridge({ callTimeoutMs: 2000, freesoundEndpoint: peer.endpoint })
    const client = new Client({ name: 'Jiggy test', version: '1' })
    try {
      const port = await bridge.listen(0)
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
      const { tools } = await client.listTools()
      expect(tools.some(tool => tool.name === 'freesound_search')).toBe(true)
      const invalid = await client.callTool({ name: 'freesound_search', arguments: { query: '  ' } })
      expect(invalid.isError).toBe(true)
      expect(seen).toHaveLength(0)
      const result = await client.callTool({ name: 'freesound_search', arguments: { query: ' rain ', limit: 2 } })
      expect(result.isError).toBe(false)
      expect(seen).toEqual([{ name: 'search_sounds', arguments: { query: 'rain', max_results: 2, licenses: ['cc0', 'by'] } }])
      expect(JSON.parse(result.content[0].text).sounds).toEqual([{
        id: 19, title: 'Rain', author: 'recordist', durationSeconds: 1.5,
        license: 'https://creativecommons.org/licenses/by/4.0/',
        attribution: 'Rain by recordist',
        source: 'https://freesound.org/s/19/',
        preview: 'https://cdn.freesound.org/previews/rain.ogg'
      }])
    } finally {
      await client.close()
      await bridge.close()
      await peer.close()
    }
  })

  it('refuses remote service configuration', () => {
    expect(() => freesoundSearchTool('https://example.org/mcp', { timeoutMs: 100 })).toThrow(/HTTP loopback/)
  })

  it('times out a service that stops responding', async () => {
    const peer = await sidecar(() => new Promise(() => {}))
    try {
      const result = await freesoundSearchTool(peer.endpoint, { timeoutMs: 150 }).handler({ query: 'rain' })
      expect(result).toEqual({ ok: false, error: 'Freesound search timed out' })
    } finally { await peer.close() }
  })

  it('honours cancellation before contacting the service', async () => {
    const controller = new AbortController()
    controller.abort()
    const result = await freesoundSearchTool('http://127.0.0.1:1/mcp', { timeoutMs: 1000 })
      .handler({ query: 'rain' }, { signal: controller.signal })
    expect(result).toEqual({ ok: false, error: 'Freesound search was cancelled' })
  })
})

// src/testing/FreesoundSidecar.js
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'

export async function serveFreesoundSidecar (answer) {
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

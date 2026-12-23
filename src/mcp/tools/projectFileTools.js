// src/mcp/tools/projectFileTools.js
import { ok, failed } from './Result.js'

const MAX_SOURCE = 2 * 1024 * 1024

export function projectFileTools (dispatcher, files, by) {
  let busy = false
  async function run (expectedRevision, action) {
    if (!files) return failed('Project files require the Jiggy studio')
    if (busy) return failed('Another project file operation is running')
    if (!Number.isSafeInteger(expectedRevision)) return failed('Supply expectedRevision from status')
    if (expectedRevision !== dispatcher.project.revision) return failed('Stale project revision')
    busy = true
    try { return await action() } catch (error) { return failed(error.message) } finally { busy = false }
  }

  return [
    {
      name: 'project_save',
      description: 'Request a download of the current Turtle project or a ZIP with its media in the paired browser. Use status to get the expectedRevision first.',
      inputSchema: {
        type: 'object',
        properties: { expectedRevision: { type: 'integer' } },
        required: ['expectedRevision']
      },
      handler ({ expectedRevision } = {}) {
        return run(expectedRevision, async () => {
          const result = await files.save({ expectedRevision, fromAgent: true })
          return ok({ ...result, revision: dispatcher.project.revision })
        })
      }
    },
    {
      name: 'project_open',
      description: 'Replace the studio project with inline Turtle or a base64 ZIP saved by Jiggy. Save any work you want to keep first. Use status to get the expectedRevision.',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', minLength: 1, maxLength: MAX_SOURCE },
          format: { type: 'string', enum: ['turtle', 'zip-base64'] },
          expectedRevision: { type: 'integer' }
        },
        required: ['source', 'expectedRevision']
      },
      handler ({ source, format = 'turtle', expectedRevision } = {}) {
        return run(expectedRevision, async () => {
          if (typeof source !== 'string' || !source.length || source.length > MAX_SOURCE) {
            return failed('Supply project contents of at most 2 Mi characters')
          }
          if (format !== 'turtle' && format !== 'zip-base64') return failed('Choose turtle or zip-base64')
          const bytes = format === 'turtle'
            ? new TextEncoder().encode(source)
            : Uint8Array.from(atob(source), character => character.charCodeAt(0))
          if (format === 'zip-base64' && (bytes[0] !== 0x50 || bytes[1] !== 0x4b)) return failed('Expected a Jiggy ZIP')
          const opened = await files.open(bytes, { expectedRevision, storedOnly: true, ...(by ? { by } : {}) })
          const result = { revision: dispatcher.project.revision, loaded: opened.loaded.size, total: opened.total, ...(opened.missing.length ? { missing: dispatcher.missing() } : {}) }
          if (opened.ok && opened.missing.length) {
            return failed(`The project is open without ${opened.missing.length} of its plugins, which keep their places: node_load_again tries them again. ${opened.errors.join('. ')}`, result)
          }
          if (!opened.ok || opened.errors.length) return failed(opened.errors.join('. ') || 'The project could not be opened', result)
          return ok(result)
        })
      }
    }
  ]
}

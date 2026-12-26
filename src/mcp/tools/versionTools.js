// src/mcp/tools/versionTools.js
//
// Versions of the piece: keeping one, seeing which there are and what is different in one, going to one and letting one go. One group of the agent tools
// (docs/webmcp.md); src/ops/Versions.js does the work, for the page as well.
import { ok, failed } from './Result.js'

const VERSION = { type: 'string', description: 'A version id, from version_list or version_keep' }
const answer = ({ ok: did, kind, message, ...rest }) => (did ? ok(rest) : failed(message, { kind }))

export function versionTools ({ dispatcher, compareVersion, by }) {
  return [
    {
      name: 'version_keep',
      description:
        'Keep the whole piece as it is now under a name, so that you or anybody else can go back to it or compare. Do it before a large change, and ' +
        'for each idea when asked for several. Changes nothing and has no revision. Versions last while the page has this session open and are not in the saved file.',
      inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 60, description: 'What it is: "Sparse verse", not "backup". Default: Version and a number.' } } },
      async handler ({ name } = {}) {
        if (name !== undefined && typeof name !== 'string') return failed('name is text')
        return answer(await dispatcher.versions.keep({ name, by }))
      }
    },
    {
      name: 'version_list',
      description: 'The versions kept, oldest first: `id`, `name`, who kept it (`by`, null for the person), and `here` when nobody has edited since the piece was as it has it.',
      inputSchema: { type: 'object', properties: {} },
      async handler () { return ok({ versions: dispatcher.versions.list().map(({ at, ...rest }) => rest) }) }
    },
    {
      name: 'version_compare',
      description:
        'What is different between a version and the piece as it is now, or between two versions, in words: levels, plugins and their settings, clips, notes, automation, ' +
        'routing, tempo and markers, under a heading for each track. Each line says what there is now and, after "was", what the version has. Layout and the title are not compared. Changes nothing.',
      inputSchema: {
        type: 'object',
        properties: { version: VERSION, to: { type: 'string', description: 'A later version to compare it with, in place of the piece as it is now' } },
        required: ['version']
      },
      async handler ({ version, to = null } = {}) {
        if (!compareVersion) return failed('Comparing versions requires the Jiggy studio')
        try {
          const { was, now, groups } = await compareVersion(version, { to })
          return ok({ was, ...(now === null ? { revision: dispatcher.project.revision } : { now }), differences: groups })
        } catch (error) { return failed(error.message) }
      }
    },
    {
      name: 'version_open',
      description:
        'Make the piece as a version has it: every track, plugin, setting, clip and connection. One undo step, and it plays on. What has been done since is ' +
        'taken out, so keep a version first if any of it is wanted. Refused where somebody else has edited since the version was kept, unless anyone is true: ' +
        'pass that only when you were asked to. `reloaded` lists plugins that had to be loaded again, which leaves a short gap in their sound.',
      inputSchema: {
        type: 'object',
        properties: { version: VERSION, anyone: { type: 'boolean', description: 'Go even though that loses other people\'s work since. Default false.' } },
        required: ['version']
      },
      async handler ({ version, anyone = false } = {}) {
        return answer(await dispatcher.versions.open(version, { by, anyone: anyone === true }))
      }
    },
    {
      name: 'version_forget',
      description: 'Let go of a version you kept. The piece is not changed.',
      inputSchema: { type: 'object', properties: { version: VERSION }, required: ['version'] },
      async handler ({ version } = {}) { return answer(dispatcher.versions.forget(version, { by })) }
    }
  ]
}

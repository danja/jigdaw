// src/mcp/tools/presetTools.js
//
// What one plugin is set to, as a thing with a name, and two of them compared. One group of the agent tools (docs/webmcp.md); src/host/PluginPresets.js
// and src/ops/PluginSettings.js do the work, for the page as well. No tool deletes a preset: they outlast the session and have no undo, so that is
// the person's.
import { ok, failed } from './Result.js'

const answer = ({ ok: did, kind, message, ...rest }) => (did ? ok(rest) : failed(message, { kind }))
const NONE = 'this host keeps no plugin presets'
const nodeId = { type: 'string', description: 'The plugin, by its node id' }

export function presetTools ({ dispatcher, presets, by }) {
  return [
    {
      name: 'preset_list',
      description:
        'The presets kept in this browser for a plugin in the session: `name`, `settings` (every parameter by symbol) and who kept it (`by`, null for the ' +
        'person). They outlast the session. Look here before setting a plugin up from nothing: these are settings somebody chose to keep.',
      inputSchema: { type: 'object', properties: { nodeId }, required: ['nodeId'] },
      async handler ({ nodeId } = {}) {
        if (!presets) return failed(NONE)
        const plugin = dispatcher.project.node(nodeId)?.pluginIri
        if (!plugin) return failed(`no such node: ${nodeId}`)
        return ok({ plugin, presets: (await presets.list(plugin)).map(({ name, settings, by }) => ({ name, settings, by })) })
      }
    },
    {
      name: 'preset_keep',
      description:
        'Keep what a plugin is set to now under a name, with anything it holds for itself such as a sample, for any instance of that plugin in any session. ' +
        'Changes nothing in the project. It stays in the person\'s browser, and only they can delete it, so keep one when asked to.',
      inputSchema: {
        type: 'object',
        properties: { nodeId, name: { type: 'string', maxLength: 60, description: 'What it sounds like or is for: "Warm and slow". Refused when this plugin has one of that name.' } },
        required: ['nodeId', 'name']
      },
      async handler ({ nodeId, name } = {}) {
        if (!presets) return failed(NONE)
        if (typeof name !== 'string') return failed('a preset needs a name')
        return answer(await presets.keep(dispatcher, nodeId, { name, by }))
      }
    },
    {
      name: 'preset_use',
      description:
        'Set a plugin to one of its presets, every parameter at once, as one undo step. Returns `changed`, the symbols that changed, `reloaded` when the plugin ' +
        'was loaded again to be given what the preset holds for it, and `notes` for the person.',
      inputSchema: { type: 'object', properties: { nodeId, name: { type: 'string', description: 'A name from preset_list' } }, required: ['nodeId', 'name'] },
      async handler ({ nodeId, name } = {}) {
        if (!presets) return failed(NONE)
        if (typeof name !== 'string') return failed('which preset? preset_list has their names')
        return answer(await presets.use(dispatcher, nodeId, name))
      }
    },
    {
      name: 'plugin_compare',
      description:
        'Hold two settings of one plugin, A and B, and go between them while it plays, for a choice made by ear. What it is set to when this is first called is A, ' +
        'and B starts the same: call this with to "B", set parameters, and the person can press A and B on the plugin to hear yours against theirs. Say that it is ' +
        'there. Both last while the session is open, and a saved session has the one it is on. Returns the `side` it is on.',
      inputSchema: {
        type: 'object',
        properties: {
          nodeId,
          to: { type: 'string', enum: ['A', 'B'], description: 'The side to go to. Left out: the other one.' },
          copy: { type: 'boolean', description: 'Stay on this side, and make the other side the same as it. Default false.' }
        },
        required: ['nodeId']
      },
      async handler ({ nodeId, to, copy = false } = {}) {
        return answer(await dispatcher.comparePlugin(nodeId, { to, copy: copy === true }))
      }
    }
  ]
}

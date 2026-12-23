// src/mcp/tools/chainTools.js
//
// Plugin chains kept in the person's browser: listing them, keeping one and putting one on a track. One group of the agent tools
// (docs/webmcp.md); src/host/Chains.js does the work, for the page as well. There is no tool that deletes one: they outlast the session
// and have no undo, so that is the person's.
import { ok, failed } from './Result.js'

const answer = ({ ok: did, kind, message, ...rest }) => (did ? ok(rest) : failed(message, { kind }))
const NONE = 'this host keeps no plugin chains'

export function chainTools ({ dispatcher, chains, by }) {
  return [
    {
      name: 'chain_list',
      description:
        'The plugin chains kept in this browser, which outlast the session: `name`, `plugins` in signal order, `plays` when notes go into it (it has an ' +
        'instrument), `drums` when that is a drum kit, `effects` when it is effects only, and who kept it (`by`, null for the person). Look here before building a sound from nothing: these are ones somebody liked.',
      inputSchema: { type: 'object', properties: {} },
      async handler () { return chains ? ok({ chains: await chains.list() }) : failed(NONE) }
    },
    {
      name: 'chain_keep',
      description:
        'Keep the plugins on a track, with their settings and what joins them, under a name, to use on another track or in another session. Not its ' +
        'automation, clips, fader or sends. Changes nothing in the project. It stays in the person\'s browser, and only they can delete it, so keep one when asked to.',
      inputSchema: {
        type: 'object',
        properties: {
          trackId: { type: 'string', description: 'The track, or "master".' },
          name: { type: 'string', maxLength: 60, description: 'What it sounds like or is for: "Dusty keys". Refused when it is taken.' },
          effectsOnly: { type: 'boolean', description: 'Leave the instrument out and keep only the effects. Default false.' }
        },
        required: ['trackId', 'name']
      },
      async handler ({ trackId, name, effectsOnly = false } = {}) {
        if (!chains) return failed(NONE)
        if (typeof name !== 'string') return failed('a chain needs a name')
        return answer(await chains.keep(dispatcher, trackId, { name, effectsOnly: effectsOnly === true, by }))
      }
    },
    {
      name: 'chain_use',
      description:
        'Put a kept chain on a track, as one undo step: after what is on it, so that everything on the track goes through it, or on a new track when trackId is left ' +
        'out. With replace, in place of what is there; a chain of effects then replaces the effects and leaves the instrument. If any plugin will not load, ' +
        'nothing is changed. Returns the track, the new node ids in signal order, the labels of what was removed, and `notes` for the person.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'A name from chain_list' },
          trackId: { type: 'string', description: 'The track, or "master". Left out: a new track named after the chain.' },
          replace: { type: 'boolean', description: 'Take the place of what is on the track. Default false.' }
        },
        required: ['name']
      },
      async handler ({ name, trackId = null, replace = false } = {}) {
        if (!chains) return failed(NONE)
        const result = await chains.use(dispatcher, name, { trackId, replace: replace === true })
        return answer(result.ok ? { ...result, revision: dispatcher.project.revision } : result)
      }
    }
  ]
}

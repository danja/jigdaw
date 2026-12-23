// src/host/PluginPresets.js
//
// The settings of a plugin kept in this browser under a name, for any instance of that plugin in any session. Both the page and the agents' tools
// work through this. What is kept is what src/ops/PluginSettings.js reads: the value of every setting, and what the plugin holds for itself.
//
// Kept by the plugin's IRI, so two plugins can each have a preset called Warm.
import { createKeptStore } from './KeptStore.js'

const refused = message => ({ ok: false, kind: 'change', message })

export function createPluginPresets (options = {}) {
  const store = createKeptStore({ database: 'jigdaw-presets', store: 'presets', what: 'a preset', ...options })
  const listeners = new Set()
  const changed = () => { for (const listener of listeners) listener() }

  return {
    subscribe (listener) { listeners.add(listener); return () => listeners.delete(listener) },

    /** `[{ name, plugin, settings, by }]`, by name, of one plugin or of all: what each is set to, and who kept it (null for the person). */
    async list (plugin = null) {
      return (await store.list()).filter(entry => plugin === null || entry.of === plugin)
        .map(({ name, of, settings, by }) => ({ name, plugin: of, settings, by }))
    },

    /** Keep what a plugin is set to now. A name its plugin already has is refused: this outlasts the session, and there is no undo. */
    async keep (dispatcher, nodeId, { name, by = null }) {
      try {
        const read = await dispatcher.getPluginSettings(nodeId)
        if (!read.ok) return read
        const { plugin, settings, state } = read
        const kept = await store.save(name, { settings, state }, { of: plugin, about: { settings, by }, replace: false })
        if (kept === null) return refused(`this plugin already has a preset called ${name.trim()}`)
        changed()
        return { ok: true, name: kept, plugin, settings }
      } catch (error) { return refused(error.message) }
    },

    /** Set a plugin to one of its presets, as one undo step (PluginSettings.set). */
    async use (dispatcher, nodeId, name) {
      const plugin = dispatcher.project.node(nodeId)?.pluginIri
      if (!plugin) return refused(`no such node: ${nodeId}`)
      let record
      try { record = await store.get(name, { of: plugin }) } catch (error) { return refused(error.message) }
      if (!record) return refused(`this plugin has no preset called ${name}`)
      return dispatcher.setPluginSettings(nodeId, { settings: record.settings, state: record.state }, { label: `Use preset ${name.trim()}` })
    },

    async remove (plugin, name) {
      await store.remove(name, { of: plugin })
      changed()
    }
  }
}

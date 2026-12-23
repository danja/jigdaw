// src/ops/PluginSettings.js
//
// Everything one plugin is set to, read and put back as one thing: the value of every setting, and what the plugin holds for itself (a sample, a
// voice's words). Under presets (src/host/PluginPresets.js), and under comparing two settings of one plugin, A and B, which is here.
//
// Comparing is for the ear, so going to and fro must not fill the history: the first time is an undo step, and going back is that step undone.
// Which of the two a plugin has is not in the project. It lasts as long as the plugin and the session.
import { encodeState } from '../host/StateCodec.js'

const refused = (message, kind = 'change') => ({ ok: false, kind, message })
const other = side => (side === 'A' ? 'B' : 'A')
const sameSettings = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(symbol => a[symbol] === b[symbol])
const same = (a, b) => a === b || (a.state === b.state && sameSettings(a.settings, b.settings))

/** What a plugin can be set to. A trigger is pressed and has no value to keep (contract section 5.6). */
const settable = profile => (profile.ports ?? []).filter(port => !port.trigger)

/** The value of every setting of a node, whether or not anybody has touched it: a default can change in a later release of the plugin. */
export const settingsOf = (node, profile) => Object.fromEntries(settable(profile).map(({ symbol, defaultValue }) => [symbol, node.settings.get(symbol) ?? defaultValue]))

export class PluginSettings {
  #host
  // node id -> { id, plugin, side, A, B, step }: what each side is, as last left, and the one step the two are joined by.
  #pairs = new Map()
  #made = 0
  // Comparing asks the plugin first, so a second press waits for the first.
  #turn = Promise.resolve()

  /**
   * `host` is the dispatcher's own: `project`, `engineNode(id)`, `getNodeState(id)`, `claimRefusal(trackIds, { by })`, `setParameters`,
   * `grouped`, `withoutRecording`, `restore(targetNow, { label, by, group, reload, mark })`, `undo`, `redo`, `nextUndo()`, `nextRedo()`,
   * `emit(event)` and `subscribe(listener)`.
   */
  constructor (host) {
    this.#host = host
    host.subscribe(event => { if (event.type === 'edited') this.#follow(event) })
  }

  /** What a plugin is set to now: `{ ok, plugin, settings, state }`. `state` is as a session holds it, and null for a plugin with none. */
  async read (nodeId) {
    const found = this.#find(nodeId)
    if (!found.ok) return found
    const { node, profile } = found
    const settings = settingsOf(node, profile)
    return { ok: true, plugin: node.pluginIri, settings, state: encodeState(await this.#host.getNodeState(nodeId)) ?? node.state ?? null }
  }

  #find (nodeId) {
    const node = this.#host.project.node(nodeId)
    if (!node) return refused(`no such node: ${nodeId}`)
    const profile = this.#host.engineNode(nodeId)?.profile
    return profile ? { ok: true, node, profile, name: node.label ?? profile.label } : refused(`${node.label ?? nodeId} is not loaded, so it cannot be set`)
  }

  /**
   * Set a plugin to all of `{ settings, state }`, as one step. A setting it does not name goes to its default. The plugin is loaded again only
   * where what it holds for itself is to change, since a processor is given that as it starts and at no other time.
   * Returns `{ ok, revision, changed, reloaded, notes }`: the symbols that changed, and what a person should know, in words.
   */
  async set (nodeId, { settings, state = null }, { label = 'Set a plugin', by = null, group = null, mark = null } = {}) {
    const now = await this.read(nodeId)
    if (!now.ok) return now
    const { node, profile } = this.#find(nodeId)
    const claimed = this.#host.claimRefusal([node.track], { by })
    if (claimed) return refused(claimed, 'claimed')

    const ports = settable(profile)
    const known = new Set(ports.map(port => port.symbol))
    const dropped = Object.keys(settings).filter(symbol => !known.has(symbol))
    const wanted = Object.fromEntries(ports.map(({ symbol, defaultValue }) => [symbol, settings[symbol] ?? defaultValue]))
    const changed = ports.map(port => port.symbol).filter(symbol => wanted[symbol] !== now.settings[symbol])
    const automated = new Set(this.#host.project.envelopes.filter(e => e.target.node === nodeId).map(e => e.target.symbol))
    const notes = [
      ...dropped.map(symbol => `${profile.label} has no setting ${symbol} now, so that was left out`),
      ...ports.filter(port => changed.includes(port.symbol) && automated.has(port.symbol)).map(port => `${port.name ?? port.symbol} is automated, and follows that while it plays`)
    ]
    const reloaded = state !== now.state
    const options = { label, by, group, mark }

    let result = { ok: true }
    if (reloaded) {
      // What it holds now goes into the model, so that undo has it to go back to. It is nobody's edit.
      if (now.state !== (node.state ?? null)) {
        const wrote = await this.#host.withoutRecording(d => d.apply([{ op: 'setNodeState', node: nodeId, state: now.state }]))
        if (!wrote.ok) return wrote
      }
      result = await this.#host.restore(project => ({
        ...project, nodes: project.nodes.map(n => (n.id === nodeId ? { ...n, settings: wanted, state } : n))
      }), { ...options, reload: [nodeId] })
      const failure = result.ok ? this.#find(nodeId) : null
      if (failure && !failure.ok) return failure
    } else if (changed.length > 0) {
      result = await this.#host.grouped(async d => d.setParameters(changed.map(symbol => ({ nodeId, symbol, value: wanted[symbol] }))), options)
    }
    if (!result.ok) return result
    return { ok: true, revision: this.#host.project.revision, changed, reloaded, notes }
  }

  /** Which of the two a plugin has, `A` or `B`, or null when it is not being compared. */
  side (nodeId) { return this.#pairOf(nodeId)?.side ?? null }

  #pairOf (nodeId) {
    const pair = this.#pairs.get(nodeId)
    // An id is used again, so it is the plugin that says whether this is still the same one.
    return pair && pair.plugin === this.#host.project.node(nodeId)?.pluginIri ? pair : null
  }

  /**
   * Compare two settings of one plugin. What it is set to when this is first asked is A, and B starts as the same. `to` is the side to go to, and
   * the other one when it is left out; with `copy`, the plugin stays where it is and the other side becomes what this one is.
   * Returns `{ ok, side, changed, reloaded, notes, revision }`.
   */
  compare (nodeId, options = {}) {
    const turn = this.#turn.then(() => this.#compare(nodeId, options))
    this.#turn = turn.then(() => {}, () => {})
    return turn
  }

  async #compare (nodeId, { to, copy = false, by = null, group = null } = {}) {
    if (to !== undefined && to !== 'A' && to !== 'B') return refused('a plugin is compared as A or B')
    const read = await this.read(nodeId)
    if (!read.ok) return read
    const { name } = this.#find(nodeId)
    const now = { settings: read.settings, state: read.state }
    let pair = this.#pairOf(nodeId)
    if (!pair) {
      pair = { id: ++this.#made, plugin: read.plugin, side: 'A', A: now, B: now, step: null }
      this.#pairs.set(nodeId, pair)
    }
    // Kept as the same object while nothing has changed, which is how the step between the two is known to be still good.
    if (!same(now, pair[pair.side])) pair[pair.side] = now
    if (copy) pair[other(pair.side)] = pair[pair.side]

    const from = pair.side
    const target = copy ? from : to ?? other(from)
    let result = { ok: true, revision: this.#host.project.revision, changed: [], reloaded: false, notes: [] }
    if (target !== from) {
      const { step } = pair
      const good = step !== null && step.A === pair.A && step.B === pair.B
      const next = good && group === null ? (step.to === from ? 'undo' : 'redo') : null
      const waiting = next === 'undo' ? this.#host.nextUndo() : next === 'redo' ? this.#host.nextRedo() : null
      if (waiting && waiting.mark === step.mark && waiting.by === by) {
        const went = await this.#host[next]({ by, own: by !== null })
        result = went.ok ? { ...result, revision: went.revision, reloaded: pair.A.state !== pair.B.state } : went
      } else {
        const mark = { compare: pair.id, node: nodeId, from, to: target }
        result = await this.set(nodeId, pair[target], { label: `Compare ${name}: ${target}`, by, group, mark })
        if (result.ok) pair.step = { mark, to: target, A: pair.A, B: pair.B }
      }
      if (!result.ok) return result
      pair.side = target
    }
    this.#host.emit({ type: 'compare', nodeId, side: pair.side, by })
    return { ...result, side: pair.side }
  }

  /** Undo and redo go to and fro as well, and a plugin that has gone is compared with nothing. */
  #follow ({ action, mark }) {
    for (const nodeId of [...this.#pairs.keys()]) if (!this.#pairOf(nodeId)) this.#pairs.delete(nodeId)
    const pair = mark?.compare && action !== 'edit' ? this.#pairs.get(mark.node) : null
    if (pair?.id !== mark?.compare || !pair) return
    pair.side = action === 'undo' ? mark.from : mark.to
    this.#host.emit({ type: 'compare', nodeId: mark.node, side: pair.side, by: null })
  }

  /** Another session has been opened. */
  clear () { this.#pairs.clear() }
}

// src/ops/Versions.js
//
// Versions of the piece, kept under a name so that a person or an agent can try something else and go back, or go to and fro between two
// and listen.
//
// A version is a snapshot of the project (Project.snapshot) with what each plugin held for itself at that moment, which the model does not
// know (a pattern drawn in an editor, a loaded file). Going to one is an ordinary edit: one undo step, signed, which the step before can
// always be got back from. A plugin is given its own state only as it loads (docs/messaging.md, `init`), so one whose state differs from the
// version's is loaded again, and only those are: everything else moves under the music as it plays.
//
// Versions belong to the open session and to this page. They are not in the saved file, and opening another session forgets them.
import { encodeState } from '../host/StateCodec.js'
import { tracksChanged } from './TouchedTracks.js'

export const MOST_VERSIONS = 20
export const LONGEST_NAME = 60

const refused = (kind, message) => ({ ok: false, kind, message })

export class Versions {
  // Each `{ id, name, by, at, snapshot, since }`. `since` is who has edited since the piece was last as the version has it.
  #kept = []
  #host
  #now
  #made = 0

  /**
   * `host` is the dispatcher's own: `project`, `getNodeState(id)`, `claimRefusal(trackIds, { by })`, `withoutRecording(fn)`,
   * `restore(targetNow, { label, by, reload })`, `emit(event)` and `subscribe(listener)`.
   */
  constructor (host, { now = () => Date.now() } = {}) {
    this.#host = host
    this.#now = now
    host.subscribe(event => {
      if (event.type === 'edited') for (const version of this.#kept) version.since.add(event.by)
    })
  }

  /** What is kept, oldest first. `here` is whether nobody has edited since the piece was as this version has it. */
  list () {
    return this.#kept.map(({ id, name, by, at, since }) => ({ id, name, by, at, here: since.size === 0 }))
  }

  /** One version with the piece as it has it, to read and not to change, or null. */
  get (id) {
    const version = this.#kept.find(v => v.id === id)
    return version ? { name: version.name, snapshot: structuredClone(version.snapshot) } : null
  }

  /** What each plugin holds for itself now, by node id: as saving asks it, and what the model has for one that does not answer. */
  async #states () {
    const { project } = this.#host
    return new Map(await Promise.all(project.nodes.map(async ({ id, state }) => [id, encodeState(await this.#host.getNodeState(id)) ?? state ?? null])))
  }

  /** Keep the piece as it is now. Changes nothing in the project and has no revision. */
  async keep ({ name, by = null } = {}) {
    const wanted = name === undefined ? this.#unusedName() : String(name).trim()
    const wrong = this.#cannotKeep(wanted)
    if (wrong) return wrong
    const since = new Set()
    const version = { id: `version-${++this.#made}`, name: wanted, by, at: this.#now(), snapshot: this.#host.project.snapshot(), since }
    // The states take a moment to arrive. The piece is as it was when it was asked for, and an edit made meanwhile is one made since.
    const stop = this.#host.subscribe(event => { if (event.type === 'edited') since.add(event.by) })
    const states = await this.#states().finally(stop)
    // Two of one name asked for at once.
    const late = this.#cannotKeep(wanted)
    if (late) return late
    version.snapshot.nodes = version.snapshot.nodes.map(node => ({ ...node, state: states.get(node.id) ?? node.state }))
    this.#kept.push(version)
    this.#host.emit({ type: 'versions', action: 'keep', name: wanted, by })
    return { ok: true, version: this.list().at(-1) }
  }

  #cannotKeep (name) {
    if (name === '') return refused('change', 'a version needs a name')
    if (name.length > LONGEST_NAME) return refused('change', `a version's name is ${LONGEST_NAME} characters or fewer`)
    if (this.#kept.some(v => v.name === name)) return refused('change', `there is already a version called ${name}`)
    if (this.#kept.length >= MOST_VERSIONS) return refused('change', `${MOST_VERSIONS} versions are kept already. Forget one first.`)
    return null
  }

  #unusedName () {
    let n = this.#kept.length + 1
    while (this.#kept.some(v => v.name === `Version ${n}`)) n++
    return `Version ${n}`
  }

  /**
   * Make the piece as a version has it. An agent is refused where that would lose what somebody else has done since the version was kept,
   * unless `anyone` says it was asked to; the person is not. Returns `{ ok, name, reloaded }`, the ids of the plugins loaded again.
   */
  async open (id, { by = null, anyone = false } = {}) {
    const version = this.#kept.find(v => v.id === id)
    if (!version) return refused('change', `no such version: ${id}`)
    const others = [...version.since].filter(hand => hand !== by).map(hand => hand ?? 'the person')
    if (by !== null && !anyone && others.length > 0) {
      return refused('later-work', `${others.join(' and ')} edited since "${version.name}" was kept, and going to it would lose that`)
    }
    const states = await this.#states()
    const { project } = this.#host
    const reload = version.snapshot.nodes.filter(node => states.has(node.id) && states.get(node.id) !== (node.state ?? null)).map(node => node.id)
    const tracks = tracksChanged(project.snapshot(), version.snapshot, reload)
    const claimed = this.#host.claimRefusal(tracks, { by })
    if (claimed) return refused('claimed', claimed)

    // What the plugins hold now goes into the model, so that undo has it to go back to. It is nobody's edit.
    const unwritten = project.nodes.filter(node => states.has(node.id) && states.get(node.id) !== (node.state ?? null))
    if (unwritten.length > 0) {
      const wrote = await this.#host.withoutRecording(d => d.apply(unwritten.map(({ id }) => ({ op: 'setNodeState', node: id, state: states.get(id) }))))
      if (!wrote.ok) return wrote
    }
    const result = await this.#host.restore(() => version.snapshot, { label: `Go to version "${version.name}"`, by, reload })
    if (!result.ok) return result
    version.since.clear()
    this.#host.emit({ type: 'versions', action: 'open', name: version.name, by })
    return { ok: true, name: version.name, revision: project.revision, reloaded: reload }
  }

  /** Let a version go. An agent only one that it kept. */
  forget (id, { by = null } = {}) {
    const version = this.#kept.find(v => v.id === id)
    if (!version) return refused('change', `no such version: ${id}`)
    if (by !== null && version.by !== by) return refused('not-yours', `"${version.name}" was kept by ${version.by ?? 'the person'}`)
    this.#kept = this.#kept.filter(v => v !== version)
    this.#host.emit({ type: 'versions', action: 'forget', name: version.name, by })
    return { ok: true, name: version.name }
  }

  /** Another session has been opened, which none of them is a version of. */
  clear () {
    if (this.#kept.length === 0) return
    this.#kept = []
    this.#host.emit({ type: 'versions', action: 'clear', name: null, by: null })
  }
}

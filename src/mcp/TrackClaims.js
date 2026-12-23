// src/mcp/TrackClaims.js
//
// Tracks an agent has claimed, so that another agent's edit to one is refused instead of landing in the middle of its work.
//
// A claim is between agents. The person at the page has no name here, is never asked about a claim and never refused by one, and with
// no agent on the session there are none (OpDispatcher.apply does not even look for an edit nobody signed). It is not part of the
// project: it is not saved, not undone and has no revision.
//
// A claim ends when it is released, when its track goes, which opening another session makes every track do, and when its holder is no
// longer here, so an agent that has crashed cannot keep a track.
import { MASTER_TRACK } from '../model/Project.js'

export class TrackClaims {
  // track id -> the name of the agent holding it
  #held = new Map()
  #project
  #isHere

  /** `project()` is the project now, and `isHere(name)` whether an agent is still on the session. */
  constructor ({ project, isHere }) {
    this.#project = project
    this.#isHere = isHere
  }

  #describe (id) {
    if (id === MASTER_TRACK) return { id, label: 'Master' }
    const track = this.#project().track(id)
    return track ? { id, label: track.label ?? null } : null
  }

  /**
   * Forget what no longer stands. Asked at each use, so no timer runs, and after each change to the project, because a track that has
   * gone may be followed by another with the same id. With no claims it does nothing.
   */
  settle () {
    for (const [id, by] of this.#held) if (!this.#describe(id) || !this.#isHere(by)) this.#held.delete(id)
  }

  /** Who holds a track, or null. */
  holder (id) { this.settle(); return this.#held.get(id) ?? null }

  /** Every claim, or one agent's, as `[{ id, label, by }]`. */
  list (by = null) {
    this.settle()
    return [...this.#held].filter(([, name]) => by === null || name === by).map(([id, name]) => ({ ...this.#describe(id), by: name }))
  }

  /** Claim tracks for `by`: all of them, or none and an error saying why. Returns those it did not hold already. */
  claim (by, ids) {
    for (const id of ids) {
      if (!this.#describe(id)) throw new Error(`no such track: ${id}`)
    }
    const refused = this.refusal(by, ids)
    if (refused) throw new Error(refused)
    const taken = [...new Set(ids)].filter(id => this.#held.get(id) !== by)
    for (const id of taken) this.#held.set(id, by)
    return taken.map(id => this.#describe(id))
  }

  /** Give tracks up. `by` can only give up its own; null is the person, who can end anybody's. Returns those that were held. */
  release (by, ids) {
    this.settle()
    const freed = ids.filter(id => this.#held.has(id) && (by === null || this.#held.get(id) === by))
    return freed.map(id => { const track = this.#describe(id); this.#held.delete(id); return track })
  }

  /** Why `by` may not edit these tracks, or null. */
  refusal (by, ids) {
    if (this.#held.size === 0) return null
    this.settle()
    const id = ids.find(id => this.#held.has(id) && this.#held.get(id) !== by)
    if (id === undefined) return null
    const holder = this.#held.get(id)
    return `${this.#describe(id).label ?? id} is claimed by ${holder}, so nothing was changed on it. Work on another track, or ask ${holder} with ` +
      `session_say. The claim ends when ${holder} releases it or has not called for ten minutes.`
  }
}

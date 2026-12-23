// src/mcp/SharedSession.js
//
// One session worked on by a person and any number of agents: who is here, what each has done, and what they have said.
//
// It lives in the page, because the page is the one place every edit passes through, whoever makes it. It is not part of the
// project: nothing here is saved, undone or given a revision, and reloading the page starts it again.
//
// It does four things.
//
// - Keeps a log of edits and messages, in one order, so an agent that has been away can ask what happened since. The edits
//   are the dispatcher's own 'edited' events, one per undo step, so the log and the undo history cannot disagree.
// - Runs edits one at a time. An edit that loads plugins takes seconds and plans what it does next from the project as it
//   was, so another agent working on the same tracks meanwhile would leave it half done. A load from a server that has gone
//   quiet is given up (src/host/PatientFetch.js), so one cannot keep the turn.
// - Holds the tracks agents have claimed (TrackClaims.js), and has the dispatcher refuse another agent's edit to one. The person's
//   edits are never refused.
// - Tells an agent, on the result of whatever it calls next, that there is something it has not read. Agents do not poll.
import { PERSON } from './ActorName.js'
import { TrackClaims } from './TrackClaims.js'

const LOG_LIMIT = 500
const PAGE = 100
const WAIT_MS = 10000
// How long after its last call an agent is still said to be here. An agent thinking for a few minutes has not left.
const PRESENT_MS = 10 * 60 * 1000
export const MAX_MESSAGE = 2000

// What is done to a version that is not an edit to the piece.
const KEPT = Object.freeze({ keep: true, forget: true })

const sameWork = (a, b) => a.kind === 'edit' && b.kind === 'edit' && a.by === b.by && a.action === b.action && a.what === b.what &&
  JSON.stringify(a.tracks) === JSON.stringify(b.tracks)

export class SharedSession {
  #id = crypto.randomUUID()
  #dispatcher
  #now
  #waitMs
  #log = []
  #latest = 0
  #dropped = 0 // the number of the last entry let go of
  // name -> { lastSeen, doing: [tool names], read: the last entry it has been given }
  #people = new Map()
  #listeners = new Set()
  #turn = Promise.resolve()
  #claims

  constructor (dispatcher, { now = () => Date.now(), waitMs = WAIT_MS } = {}) {
    this.#dispatcher = dispatcher
    this.#now = now
    this.#waitMs = waitMs
    this.#claims = new TrackClaims({ project: () => dispatcher.project, isHere: name => this.#isHere(name) })
    dispatcher.guardEdits((by, trackIds) => this.#claims.refusal(by, trackIds))
    dispatcher.subscribe(event => {
      if (event.type === 'changed') this.#claims.settle()
      // Going to a version is an edit, and is logged as one below.
      if (event.type === 'versions' && event.action in KEPT) {
        this.#add({ kind: 'version', by: event.by ?? PERSON, action: event.action, what: event.name, tracks: [], revision: dispatcher.revision })
      }
      if (event.type !== 'edited') return
      this.#add({ kind: 'edit', by: event.by ?? PERSON, action: event.action, what: event.label, tracks: event.tracks, revision: event.revision })
    })
  }

  get id () { return this.#id }

  /** The number of the last entry. */
  get latest () { return this.#latest }

  /** Told of every change here: an entry, or an agent starting or finishing a call. Returns an unsubscribe. */
  subscribe (listener) {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #tell () { for (const listener of [...this.#listeners]) listener() }

  /**
   * Add an entry. A run of the same work by the same hand is one entry with a count and a new number: a person dragging a
   * fader is a hundred edits, and an agent told of each would have read nothing else.
   */
  #add (entry) {
    const last = this.#log.at(-1)
    const again = last && sameWork(last, entry)
    if (again) this.#log.pop()
    this.#latest += 1
    this.#log.push({ seq: this.#latest, ...entry, ...(again ? { times: (last.times ?? 1) + 1 } : {}) })
    if (this.#log.length > LOG_LIMIT) this.#dropped = this.#log.shift().seq
    this.#tell()
  }

  #person (name) {
    if (!this.#people.has(name)) this.#people.set(name, { lastSeen: this.#now(), doing: [], read: 0 })
    return this.#people.get(name)
  }

  #isHere (name) {
    const person = this.#people.get(name)
    return person !== undefined && (person.doing.length > 0 || this.#now() - person.lastSeen < PRESENT_MS)
  }

  /** The tracks agents have claimed, as `[{ id, label, by }]`. */
  claims () { return this.#claims.list() }

  /** Claim tracks for an agent, all or none: throws, saying why, when one is not there or is another agent's. */
  claim (by, trackIds) {
    if (by === null) throw new Error('a claim is held by a named agent. The person at the page needs none: no claim refuses them')
    this.#person(by)
    const tracks = this.#claims.claim(by, trackIds)
    if (tracks.length > 0) this.#add({ kind: 'claim', by, action: 'claim', tracks, revision: this.#dispatcher.revision })
    return this.#claims.list(by)
  }

  /** Give tracks up: an agent its own, all of them unless some are named. `by` null is the person, who can end any claim. */
  release (by, trackIds = this.#claims.list(by).map(t => t.id)) {
    const tracks = this.#claims.release(by, trackIds)
    if (tracks.length > 0) this.#add({ kind: 'claim', by: by ?? PERSON, action: 'release', tracks, revision: this.#dispatcher.revision })
    return tracks
  }

  /** The agents here, most recently heard from first. */
  agents () {
    const now = this.#now()
    const claims = this.#claims.list()
    const claimed = name => {
      const tracks = claims.filter(c => c.by === name).map(({ id, label }) => ({ id, label }))
      return tracks.length > 0 ? { claimed: tracks } : {}
    }
    return [...this.#people]
      .filter(([name]) => this.#isHere(name))
      .sort(([, a], [, b]) => b.lastSeen - a.lastSeen)
      .map(([name, p]) => ({ name, secondsSinceLastCall: Math.round((now - p.lastSeen) / 1000), ...(p.doing.length ? { doing: [...p.doing] } : {}), ...claimed(name) }))
  }

  /** Every entry held, oldest first, for the page. */
  entries () { return this.#log.map(entry => ({ ...entry })) }

  /** Put a message in the log. `by` is null for the person. */
  say (by, text) {
    const said = typeof text === 'string' ? text.trim() : ''
    if (said === '') throw new Error('there is nothing to say')
    if (said.length > MAX_MESSAGE) throw new Error(`a message is at most ${MAX_MESSAGE} characters, and this is ${said.length}`)
    this.#add({ kind: 'message', by: by ?? PERSON, text: said, revision: this.#dispatcher.revision })
    return this.#latest
  }

  /**
   * What happened after entry `after`, or after what `by` was last given. With `wait`, holds on for up to ten seconds until
   * somebody else has done or said something.
   */
  async activity (by, { after, wait = false } = {}) {
    const me = by ?? PERSON
    const from = after ?? (by === null ? 0 : this.#person(by).read)
    const news = () => this.#log.some(e => e.seq > from && e.by !== me)
    if (wait && !news()) {
      await new Promise(resolve => {
        const timer = setTimeout(done, this.#waitMs)
        const off = this.subscribe(() => { if (news()) done() })
        function done () { clearTimeout(timer); off(); resolve() }
      })
    }
    const found = this.#log.filter(e => e.seq > from)
    const entries = found.slice(0, PAGE)
    const upTo = entries.at(-1)?.seq ?? Math.max(from, this.#latest)
    if (by !== null) this.#person(by).read = upTo
    return {
      you: me,
      agents: this.agents().filter(a => a.name !== me),
      entries: entries.map(e => ({ ...e })),
      after: upTo,
      more: found.length - entries.length,
      // Entries that were dropped before they were read, which a caller must not take for nothing having happened.
      ...(this.#dropped > from ? { missed: true } : {})
    }
  }

  /** How much `by` has not been given that somebody else did, or null for none. */
  unread (by) {
    const { read } = this.#person(by)
    const theirs = this.#log.filter(e => e.seq > read && e.by !== by)
    if (theirs.length === 0) return null
    const count = kind => theirs.filter(e => e.kind === kind).length
    const [claims, versions] = [count('claim'), count('version')]
    return { messages: count('message'), edits: count('edit'), ...(claims > 0 ? { claims } : {}), ...(versions > 0 ? { versions } : {}), readWith: 'session_activity' }
  }

  /** Run one call by an agent, so the page and the others can see what it is doing. */
  async during (by, name, work) {
    const person = this.#person(by)
    person.lastSeen = this.#now()
    person.doing.push(name)
    this.#tell()
    try {
      return await work()
    } finally {
      person.doing.splice(person.doing.indexOf(name), 1)
      person.lastSeen = this.#now()
      this.#tell()
    }
  }

  /** Run `work` once every edit asked for before it has finished. */
  inTurn (work) {
    const result = this.#turn.then(work)
    this.#turn = result.catch(() => {})
    return result
  }
}

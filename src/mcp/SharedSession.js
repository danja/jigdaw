// src/mcp/SharedSession.js
//
// One session worked on by a person and any number of agents: who is here, what each has done, and what they have said.
//
// It lives in the page, because the page is the one place every edit passes through, whoever makes it. It is not part of the
// project: nothing here is saved, undone or given a revision, and reloading the page starts it again.
//
// It does three things.
//
// - Keeps a log of edits and messages, in one order, so an agent that has been away can ask what happened since. The edits
//   are the dispatcher's own 'edited' events, one per undo step, so the log and the undo history cannot disagree.
// - Runs edits one at a time. An edit that loads plugins takes seconds and plans what it does next from the project as it
//   was, so another agent working on the same tracks meanwhile would leave it half done. A load from a server that has gone
//   quiet is given up (src/host/PatientFetch.js), so one cannot keep the turn.
// - Tells an agent, on the result of whatever it calls next, that there is something it has not read. Agents do not poll.
import { PERSON } from './ActorName.js'

const LOG_LIMIT = 500
const PAGE = 100
const WAIT_MS = 10000
// How long after its last call an agent is still said to be here. An agent thinking for a few minutes has not left.
const PRESENT_MS = 10 * 60 * 1000
export const MAX_MESSAGE = 2000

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

  constructor (dispatcher, { now = () => Date.now(), waitMs = WAIT_MS } = {}) {
    this.#dispatcher = dispatcher
    this.#now = now
    this.#waitMs = waitMs
    dispatcher.subscribe(event => {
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

  /** The agents here, most recently heard from first. */
  agents () {
    const now = this.#now()
    return [...this.#people]
      .filter(([, p]) => p.doing.length > 0 || now - p.lastSeen < PRESENT_MS)
      .sort(([, a], [, b]) => b.lastSeen - a.lastSeen)
      .map(([name, p]) => ({ name, secondsSinceLastCall: Math.round((now - p.lastSeen) / 1000), ...(p.doing.length ? { doing: [...p.doing] } : {}) }))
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
    const messages = theirs.filter(e => e.kind === 'message').length
    return { messages, edits: theirs.length - messages, readWith: 'session_activity' }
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

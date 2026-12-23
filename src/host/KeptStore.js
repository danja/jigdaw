// src/host/KeptStore.js
//
// Things a person keeps in this browser under a name: templates (Templates.js), plugin chains (Chains.js) and plugin presets (PluginPresets.js).
// In IndexedDB, because any of them can hold audio. What is kept stays until it is removed.
//
// Layout: one record for each under `t:<name>`, and one `index` record listing the names, when each was saved and what the list says about
// it, so listing never reads the audio. Both are written in one transaction, so the index never names something that is not there.
//
// `of` is what a thing is kept for, where the same name can be had by two: a preset is kept for a plugin, by its IRI. It is then in the key.
const INDEX = 'index'
export const NAME_LIMIT = 60

const asPromise = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error ?? new Error('IndexedDB refused the request'))
})

const finished = transaction => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve()
  transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB refused the transaction'))
  transaction.onabort = () => reject(transaction.error ?? new Error('the transaction was aborted'))
})

/** A name as stored: spaces squeezed, 1 to 60 characters. Throws otherwise. `what` is what is being named: "a template". */
export function keptName (name, what) {
  if (typeof name !== 'string') throw new Error(`${what} needs a name`)
  const text = name.trim().replace(/\s+/g, ' ')
  if (text === '') throw new Error(`${what} needs a name`)
  if (text.length > NAME_LIMIT) throw new Error(`${what} name is at most ${NAME_LIMIT} characters`)
  return text
}

/** `database` and `store` name the database and its one object store; `what` is what is kept, for the messages. */
export function createKeptStore ({ database, store: storeName, what, indexedDB = globalThis.indexedDB, now = () => Date.now() }) {
  if (!indexedDB) throw new Error(`this browser has no IndexedDB to keep ${what.replace(/^an? /, '')}s in`)

  const open = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB could not be opened'))
    request.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'))
  })

  /** Run `work(store)` in one transaction on a fresh connection, closing it whatever happens. */
  async function within (mode, work) {
    const db = await open()
    try {
      const transaction = db.transaction(storeName, mode)
      const result = await work(transaction.objectStore(storeName))
      await finished(transaction)
      return result
    } finally { db.close() }
  }

  const keyOf = (name, of) => (of === null ? `t:${name}` : `t:${of} ${name}`)
  // Kept before `of` there was, an entry has none.
  const isThis = (entry, name, of) => entry.name === name && (entry.of ?? null) === of
  const readIndex = async store => (await asPromise(store.get(INDEX))) ?? []

  return {
    /** Everything kept, by name: `[{ name, savedAt, ...about }]`, and `of` where it is for something. */
    list () {
      return within('readonly', async store => [...(await readIndex(store))].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)))
    },

    /**
     * Keep `record` under a name, with `about` in the list beside it. Replaces what has that name, unless `replace` is false: then nothing
     * is written and null comes back. Otherwise the name as kept.
     */
    async save (name, record, { about = {}, replace = true, of = null } = {}) {
      const key = keptName(name, what)
      const savedAt = now()
      return within('readwrite', async store => {
        const index = await readIndex(store)
        if (!replace && index.some(entry => isThis(entry, key, of))) return null
        await asPromise(store.put({ ...record, savedAt }, keyOf(key, of)))
        await asPromise(store.put([...index.filter(entry => !isThis(entry, key, of)), { ...about, name: key, savedAt, ...(of === null ? {} : { of }) }], INDEX))
        return key
      })
    },

    /** The record kept under a name, or null when there is none. */
    get (name, { of = null } = {}) {
      const key = keptName(name, what)
      return within('readonly', async store => (await asPromise(store.get(keyOf(key, of)))) ?? null)
    },

    /** Forget one. Removing one that is not there is not an error. */
    remove (name, { of = null } = {}) {
      const key = keptName(name, what)
      return within('readwrite', async store => {
        const index = (await readIndex(store)).filter(entry => !isThis(entry, key, of))
        await asPromise(store.delete(keyOf(key, of)))
        await asPromise(store.put(index, INDEX))
      })
    }
  }
}

// src/catalogue/PluginDirectory.js
import { digestOf } from '../host/Integrity.js'
import { isEssential } from './Essentials.js'
import { compactTerm, FACET_NAMES } from './facets.js'

export function listing (profile, homepage) {
  const { iri, label, vendor, comment, roles, formats, accepts, produces, requires, ports, cautions } = profile
  return {
    iri, homepage, label, vendor, comment, web: true, local: true,
    roles: roles.map(compactTerm), formats: formats.map(compactTerm),
    accepts: accepts.map(compactTerm), produces: produces.map(compactTerm),
    requires: requires.map(compactTerm), parameters: ports.map(p => p.symbol), cautions
  }
}

export function searchDirectory (entries, text, facets) {
  const needle = text.trim().toLowerCase()
  return entries.filter(entry => FACET_NAMES.every(name => {
    const field = name === 'role' || name === 'format' ? name + 's' : name
    return !facets[name] || entry[field].includes(compactTerm(facets[name]))
  }) && [entry.label, entry.vendor, entry.comment, entry.iri].some(s => s?.toLowerCase().includes(needle)))
}

// The two stores commit together. Browsing the directory never reads the audio assets.
export function createDirectory (report, indexedDB = globalThis.indexedDB) {
  async function run (mode, action) {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('jiggy-plugins', 1)
      open.onupgradeneeded = () => {
        open.result.createObjectStore('entries')
        open.result.createObjectStore('files')
      }
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(['entries', 'files'], mode)
        tx.onabort = () => reject(tx.error)
        const request = action(tx.objectStore('entries'), tx.objectStore('files'))
        tx.oncomplete = () => resolve(request.result)
      })
    } finally { db.close() }
  }
  // A registered processor cannot be replaced in the same AudioContext.
  // Keep the old bytes for this page until reload, including offline bounces.
  const active = new Map()
  const read = async iri => active.has(iri) ? structuredClone(active.get(iri))
    : run('readonly', (_, files) => files.get(iri)).catch(error => { report(error) })

  async function save (iri, profile, snapshot) {
    const digest = await digestOf(new TextEncoder().encode(snapshot.text))
    const entry = { ...listing(profile, iri), installed: true, digest }
    await run('readwrite', (entries, files) => {
      files.put(snapshot, iri)
      return entries.put(entry, iri)
    })
  }
  return {
    list: () => run('readonly', entries => entries.getAll()).catch(error => { report(error); return [] }),
    read,
    pinned: iri => isEssential(iri) ? read(iri) : undefined,
    install: (iri, profile, snapshot) => save(iri, profile, snapshot).catch(report),
    async replace (row, profile, snapshot) {
      const current = await read(row.iri)
      if (!current) throw Error('Plugin is no longer installed')
      await save(row.iri, profile, snapshot)
      active.set(row.iri, current)
    }
  }
}

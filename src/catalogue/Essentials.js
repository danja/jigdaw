// src/catalogue/Essentials.js
import { verifyIntegrity } from '../host/Integrity.js'

export const origin = 'https://strandz.it/jig-essentials/'
const prefix = origin + 'plugins/'
export const isEssential = iri => typeof iri === 'string' && iri.startsWith(prefix) && /^[a-z0-9-]+\/$/.test(iri.slice(prefix.length))

export async function publishedEntries (fetch) {
  const response = await fetch(origin + 'index.json', { cache: 'no-cache', credentials: 'omit' })
  if (!response.ok) throw Error('Jig Essentials index returned ' + response.status)
  const rows = await response.json()
  if (!Array.isArray(rows) || !rows.length) throw Error('Empty Jig Essentials index')
  const seen = new Set()
  return rows.map(row => {
    if (!isEssential(row.iri) || seen.has(row.iri) || typeof row.label !== 'string' ||
        !/^sha384-[a-zA-Z0-9+/]{64}$/.test(row.digest) ||
        !['roles', 'formats', 'accepts', 'produces', 'requires'].every(key => Array.isArray(row[key]))) {
      throw Error('Invalid Jig Essentials listing')
    }
    seen.add(row.iri)
    return { ...row, homepage: row.iri, web: true, installed: false }
  })
}

export function mergeDirectory (installed, published) {
  const rows = new Map(installed.map(row => [row.homepage, { ...row, essentials: isEssential(row.homepage) }]))
  for (const entry of published) {
    const current = rows.get(entry.iri)
    const update = current && current.digest !== entry.digest ? entry.digest : null
    rows.set(entry.iri, { ...(current || entry), essentials: true, update })
  }
  return [...rows.values()]
}

// A fresh worklet scope tests the replacement without changing the playing graph.
export async function updateEssential (row, directory, makeLoader, context) {
  if (!isEssential(row.iri) || !row.update) throw Error('No update selected')
  let replacement
  const loader = makeLoader({
    checkProfile: async (iri, text) => verifyIntegrity(new TextEncoder().encode(text), row.update),
    read: async () => undefined,
    install: async (iri, profile, snapshot) => { replacement = snapshot }
  })
  const { profile, granted } = await loader.loadProfile(row.iri)
  if (profile.iri !== row.iri) throw Error('Updated plugin has a different identity')
  const { node } = await loader.instantiate(profile, granted, context)
  node.disconnect()
  node.port.close()
  if (!replacement) throw Error('The new version cannot be cached')
  await directory.replace(row, profile, replacement)
}

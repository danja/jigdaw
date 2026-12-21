// tests/catalogue/PluginDirectory.test.js
import { it, expect, vi } from 'vitest'
import { listing, searchDirectory } from '../../src/catalogue/PluginDirectory.js'
import { mergeDirectory, publishedEntries, origin, updateEssential } from '../../src/catalogue/Essentials.js'
import { digestOf } from '../../src/host/Integrity.js'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { parseText } from '../../src/rdf/parse.js'
import { readProfile } from '../../src/rdf/ProfileReader.js'
import { readFileSync } from 'node:fs'

const text = readFileSync('plugins/pulse/profile.ttl', 'utf8')
const iri = origin + 'plugins/pulse/'
const profile = readProfile(await parseText(text, iri))
const row = { ...listing({ ...profile, iri }, iri), digest: await digestOf(new TextEncoder().encode(text)) }
const fetchRows = rows => publishedEntries(async () => Response.json(rows))

it('searches published metadata by label and role without fetching code', async () => {
  const entries = await fetchRows([row])
  expect(searchDirectory(entries, 'PULSE', { role: 'Instrument' })).toHaveLength(1)
  expect(searchDirectory(entries, 'PULSE', { role: 'AudioEffect' })).toHaveLength(0)
})

it('rejects duplicate identities and URLs outside the collection', async () => {
  await expect(fetchRows([row, row])).rejects.toThrow('Invalid')
  await expect(fetchRows([{ ...row, iri: profile.iri }])).rejects.toThrow('Invalid')
  await expect(fetchRows([])).rejects.toThrow('Empty')
})

it('keeps installed metadata and offers a changed digest exactly once per row', () => {
  const installed = { ...row, installed: true }
  expect(mergeDirectory([installed], [row])[0].update).toBeNull()
  expect(mergeDirectory([installed], [{ ...row, label: 'New', digest: 'changed' }]))
    .toEqual([{ ...installed, essentials: true, update: 'changed' }])
  expect(mergeDirectory([installed], [])[0].installed).toBe(true)
})

it('loads the installed profile without contacting its publisher', async () => {
  const fetch = vi.fn()
  const directory = { pinned: async () => ({ text }) }
  const loader = new PluginLoader({ directory, fetch, parse: parseText })
  expect((await loader.loadProfile(iri)).profile.label).toBe(row.label)
  expect(fetch).not.toHaveBeenCalled()
})

it('rejects a different release before requesting its code or replacing the installation', async () => {
  const fetch = vi.fn(async () => new Response(text + '\n'))
  const replace = vi.fn()
  await expect(updateEssential({ ...row, update: row.digest }, { replace },
    directory => new PluginLoader({ directory, fetch, parse: parseText }), {})).rejects.toThrow('integrity mismatch')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(replace).not.toHaveBeenCalled()
})

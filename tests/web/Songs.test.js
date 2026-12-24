// tests/web/Songs.test.js
//
// The songs ?song=<name> opens, walked from the directory. A song carries its own audio and any plugin that is not published, so
// what can go wrong is a file that is missing, changed or addressed to the machine it was made on.
import { beforeAll, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { digestOf } from '../../src/host/Integrity.js'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { detectCapabilities } from '../../src/host/Capabilities.js'
import { parseText } from '../../src/rdf/parse.js'
import { readProject } from '../../src/rdf/ProjectReader.js'
import { directoryFetch } from '../../src/testing/OfflineHost.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'

const root = resolve(import.meta.dirname, '../..')
const folder = resolve(root, 'web/songs')
const SITE = 'https://site.test/jiggy/'
const onDisk = iri => resolve(root, 'web', iri.slice(SITE.length))
const songs = readdirSync(folder).filter(name => name.endsWith('.ttl'))

describe('the songs a link can open', () => {
  let validator
  beforeAll(async () => { validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl')) })

  it('has at least one, each with a name the page takes', () => {
    expect(songs.length).toBeGreaterThan(0)
    for (const name of songs) expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.ttl$/)
  })

  for (const file of songs) {
    describe(file, () => {
      const text = readFileSync(resolve(folder, file), 'utf8')
      let read
      beforeAll(async () => { read = readProject(await parseText(text, `${SITE}songs/${file}`)) })

      it('conforms to the shapes and names no particular server', async () => {
        const report = await validator.validate(await parseText(text, `${SITE}songs/${file}`))
        expect(report.violations.map(v => `${v.focusNode} ${v.path}: ${v.message}`)).toEqual([])
        expect(text).not.toMatch(/^@base|127\.0\.0\.1|localhost/m)
      })

      it('has every audio file beside it, unchanged, with its credit', () => {
        const sources = new Set(read.changes.filter(c => c.kind === 'audio').map(c => c.source))
        for (const source of sources) {
          const path = onDisk(source)
          expect(createHash('sha256').update(readFileSync(path)).digest('hex')).toBe(basename(path).split('.')[0])
          const credits = readdirSync(resolve(path, '..')).filter(name => name.startsWith(`${basename(path)}.freesound-`))
          expect(credits).toHaveLength(1)
          expect(readFileSync(resolve(path, '..', credits[0]), 'utf8')).toMatch(/dc\/terms\/license> <https:\/\/creativecommons\.org\//)
        }
      })

      it('can load the plugins it brings with it, whose digests are right', async () => {
        const loader = new PluginLoader({
          fetch: directoryFetch({ [SITE]: resolve(root, 'web') }), parse: parseText, validator, capabilities: detectCapabilities({ WebAssembly })
        })
        const own = [...new Set(read.changes.filter(c => c.op === 'addNode').map(c => c.pluginIri).filter(iri => iri.startsWith(SITE)))]
        for (const iri of own) {
          expect(existsSync(onDisk(iri))).toBe(true)
          const { profile } = await loader.loadProfile(iri)
          expect(profile.iri).toBe(iri)
          for (const { location, integrity } of [profile.module, profile.processor]) {
            expect(integrity, location).toBe(await digestOf(new Uint8Array(readFileSync(onDisk(location)))))
          }
        }
      })
    })
  }
})

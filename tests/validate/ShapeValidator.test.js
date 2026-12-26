// tests/validate/ShapeValidator.test.js
import { describe, it, expect, beforeAll } from 'vitest'
import { resolve } from 'node:path'
import { shapeValidatorFromFile, validateFile } from '../../src/validate/files.js'
import { readFileSync } from 'node:fs'
import { CLIP_LABEL_MAX } from '../../src/model/ProjectRules.js'

const root = resolve(import.meta.dirname, '../..')
const at = p => resolve(root, p)

// Each counterexample violates every constraint it can, once. The numbers go UP
// when a constraint is added, and the counterexample gains a defect in the same
// change. A number going DOWN on its own means a shape has stopped firing,
// which has happened twice and is why these files exist. See MISTAKES.md.
const EXPECTED = {
  'examples/reference-profile.ttl': 0,
  'examples/session-project.ttl': 0,
  'plugins/cascade/profile.ttl': 0,
  'plugins/pulse/profile.ttl': 0,
  'plugins/bassgen/profile.ttl': 0,
  'plugins/drumgen/profile.ttl': 0,
  'plugins/drumkit/profile.ttl': 0,
  'plugins/ground/profile.ttl': 0,
  'plugins/cadence/profile.ttl': 0,
  'plugins/melgen/profile.ttl': 0,
  'plugins/tremolo/profile.ttl': 0,
  'plugins/boost/profile.ttl': 0,
  'plugins/ferrite/profile.ttl': 0,
  'plugins/squelch/profile.ttl': 0,
  'plugins/quartet/profile.ttl': 0,
  'plugins/octet/profile.ttl': 0,
  'examples/reference-provenance.ttl': 0,
  'examples/reference-foreign.ttl': 0,
  'examples/reference-collection.ttl': 0,
  'examples/reference-composite.ttl': 0,
  'examples/counterexample-composite-wiring.ttl': 0,
  'examples/reference-editor.ttl': 0,
  'examples/counterexample-profile.ttl': 31,
  'examples/counterexample-project.ttl': 62,
  'examples/counterexample-provenance.ttl': 11,
  'examples/counterexample-foreign.ttl': 11,
  'examples/counterexample-collection.ttl': 6,
  'examples/counterexample-composite.ttl': 20,
  'examples/counterexample-editor.ttl': 38
}

describe('ShapeValidator', () => {
  let validator
  beforeAll(async () => { validator = await shapeValidatorFromFile(at('vocabs/shapes.ttl')) })

  for (const [file, count] of Object.entries(EXPECTED)) {
    it(`${file} produces ${count} violation(s)`, async () => {
      const report = await validateFile(validator, at(file))
      const seen = report.violations.map(v => `${v.focusNode} ${v.path ?? '(node)'}`)
      expect(seen.length, `violations:\n  ${seen.join('\n  ')}`).toBe(count)
      expect(report.conforms).toBe(count === 0)
    })
  }

  it('refuses a clip with two names, the case counterexample-project.ttl gives it', async () => {
    const report = await validateFile(validator, at('examples/counterexample-project.ttl'))
    const named = report.violations.filter(v => String(v.focusNode).endsWith('#audio-clip') && v.path === 'http://www.w3.org/2000/01/rdf-schema#label')
    expect(named).toHaveLength(1)
  })

  it('allows the clip name the model allows, and no longer', () => {
    // Two files say how long a clip name may be: the model refuses past CLIP_LABEL_MAX, and the shape past its maxLength.
    const shapes = readFileSync(at('vocabs/shapes.ttl'), 'utf8')
    const clipShape = shapes.slice(shapes.indexOf('jig:ClipShape a sh:NodeShape'), shapes.indexOf('jig:MidiClipShape'))
    expect(clipShape).toMatch(new RegExp(`sh:path rdfs:label ;[^\\]]*sh:maxLength ${CLIP_LABEL_MAX} ;`))
  })

  it('reports a graph with only warnings as conformant', async () => {
    // SHACL section 3.6. rdf-validate-shacl reports conforms: false for a
    // warning; ShapeValidator corrects that. Without the correction, callers
    // that refuse to store a non-conformant graph would reject this one.
    const shapes = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix ex: <http://example.org/> .
      ex:S a sh:NodeShape ; sh:targetClass ex:Thing ;
        sh:property [ sh:path ex:label ; sh:minCount 1 ; sh:severity sh:Warning ] .`
    const data = '@prefix ex: <http://example.org/> . ex:a a ex:Thing .'

    const { parseTurtleFile } = await import('../../src/validate/files.js')
    const { writeFile, mkdtemp } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = await mkdtemp(join(tmpdir(), 'jigdaw-'))
    await writeFile(join(dir, 's.ttl'), shapes)
    await writeFile(join(dir, 'd.ttl'), data)

    const v = await shapeValidatorFromFile(join(dir, 's.ttl'))
    const report = await v.validate(await parseTurtleFile(join(dir, 'd.ttl'), 'urn:t'))

    expect(report.warnings).toHaveLength(1)
    expect(report.violations).toHaveLength(0)
    expect(report.conforms).toBe(true)
  })

  it('warns about a plugin declaring no jig:module', async () => {
    // The constraint used to be sh:maxCount 1 alone, which zero modules
    // satisfies trivially: the warning could never fire for the absence it
    // names. plugins/tremolo is the first real plugin with no module, and
    // this is the regression that a profile like it keeps firing the warning.
    const report = await validateFile(validator, at('plugins/tremolo/profile.ttl'))
    const moduleWarnings = report.warnings.filter(w => w.path === 'http://purl.org/stuff/jigdaw/module')
    expect(moduleWarnings).toHaveLength(1)
    expect(report.violations).toHaveLength(0)
  })

  it('does not warn about jig:module for a plugin that declares one', async () => {
    const report = await validateFile(validator, at('plugins/cascade/profile.ttl'))
    const moduleWarnings = report.warnings.filter(w => w.path === 'http://purl.org/stuff/jigdaw/module')
    expect(moduleWarnings).toHaveLength(0)
  })
})

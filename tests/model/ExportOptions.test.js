// tests/model/ExportOptions.test.js
//
// The choices for an export that a session keeps: that they come back from its file, and that the model and the shapes allow the same.
import { beforeAll, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { Project } from '../../src/model/Project.js'
import { EXPORT_CHOICES, exportFormat } from '../../src/model/ExportOptions.js'
import { EXPORT_TERMS } from '../../src/rdf/ExportTerms.js'
import { parseText } from '../../src/rdf/parse.js'
import { readEditor } from '../../src/rdf/ProjectReader.js'
import { writeEditor } from '../../src/rdf/ProjectWriter.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'

const IRI = 'https://s.test/song/'
let validator
beforeAll(async () => { validator = await shapeValidatorFromFile(resolve(import.meta.dirname, '../../vocabs/shapes.ttl')) })
const other = { fileType: 'flac', bitDepth: 24, dither: true, sampleRate: 96000, channels: 1, normalize: 'loudness', targetLufs: -16.5, ceilingDbTP: -2, tailSeconds: 4, pattern: '$track/"$region" \\ é', toFolder: true }

describe('the export choices of a session', () => {
  it('come back from its editor graph, each of them, and are no edit of the project', async () => {
    expect(EXPORT_TERMS.map(t => t.option)).toEqual(Object.keys(EXPORT_CHOICES))
    const project = new Project()
    expect(project.hasEditorState).toBe(false)
    project.editor.setExports(other)
    expect([project.hasEditorState, project.revision]).toEqual([true, 0])
    const text = writeEditor(project, { iri: IRI })
    const graph = await parseText(text, IRI)
    expect((await validator.validate(graph)).violations).toEqual([])
    const opened = new Project()
    opened.loadEditor(readEditor(graph, IRI))
    expect(opened.editor.exports).toEqual(other)
    // A session that says nothing of them does not get those of the last.
    opened.loadEditor({ positions: new Map(), tracks: new Map() })
    expect(opened.editor.exports).toEqual(EXPORT_CHOICES)
  })

  it('are written only where they differ from a new session', () => {
    const project = new Project()
    project.editor.setExports({ ...EXPORT_CHOICES, bitDepth: 24 })
    expect(writeEditor(project, { iri: IRI }).match(/jig:export\w+/g)).toEqual(['jig:exportBitDepth'])
  })

  it('keep a dither beside 24 bits, which is not a format to write a file in', () => {
    const project = new Project()
    project.editor.setExports({ bitDepth: 24, dither: true })
    expect(project.editor.exports).toMatchObject({ bitDepth: 24, dither: true })
    expect(() => exportFormat({ bitDepth: 24, dither: true })).toThrow(/dither is for 16 bits/)
    expect(() => exportFormat({ pattern: '$track' })).toThrow(/no such export option: pattern/)
  })

  it('are allowed by the shapes exactly where the model allows them', async () => {
    const values = {
      fileType: ['wav', 'flac', 'mp3'], bitDepth: [16, 24, 32, 20], dither: [true, false], sampleRate: [44100, 48000, 96000, 22050], channels: [1, 2, 3], normalize: ['none', 'loudness', 'peak', 'loud'],
      targetLufs: [-40, -5, -40.5, -4.5], ceilingDbTP: [-20, 0, -20.5, 0.5], tailSeconds: [0, 30, -0.5, 30.5], pattern: ['x', 'x'.repeat(200), 'x'.repeat(201), '', ' '], toFolder: [true, false]
    }
    expect(Object.keys(values)).toEqual(Object.keys(EXPORT_CHOICES))
    const turtle = { string: JSON.stringify, integer: String, boolean: String, decimal: n => n.toFixed(1) }
    for (const { option, term, kind } of EXPORT_TERMS) {
      for (const value of values[option]) {
        let allows = true
        try { new Project().editor.setExports({ [option]: value }) } catch { allows = false }
        const { conforms } = await validator.validate(await parseText(`<${IRI}> <${term}> ${turtle[kind](value)} .`, IRI))
        expect(conforms, `${option} ${value}`).toBe(allows)
      }
    }
  })

  it('are refused on anything but the project', async () => {
    const graph = await parseText(`<${IRI}#track-1> <${EXPORT_TERMS[0].term}> "flac" .`, IRI)
    expect(() => readEditor(graph, IRI)).toThrow(/not on the project/)
  })
})

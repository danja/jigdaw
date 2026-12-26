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
    expect([...EXPORT_TERMS.map(t => t.option), 'files']).toEqual(Object.keys(EXPORT_CHOICES))
    const project = new Project()
    expect(project.hasEditorState).toBe(false)
    project.editor.setExports(other)
    expect([project.hasEditorState, project.revision]).toEqual([true, 0])
    const text = writeEditor(project, { iri: IRI })
    const graph = await parseText(text, IRI)
    expect((await validator.validate(graph)).violations).toEqual([])
    const opened = new Project()
    opened.loadEditor(readEditor(graph, IRI))
    expect(opened.editor.exports).toEqual({ ...other, files: [] })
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
      fileType: ['wav', 'flac', 'aiff', 'mp3'], bitDepth: [16, 24, 32, 20], dither: [true, false], sampleRate: [44100, 48000, 96000, 22050], channels: [1, 2, 3], normalize: ['none', 'loudness', 'peak', 'loud'],
      targetLufs: [-40, -5, -40.5, -4.5], ceilingDbTP: [-20, 0, -20.5, 0.5], tailSeconds: [0, 30, -0.5, 30.5], pattern: ['x', 'x'.repeat(200), 'x'.repeat(201), '', ' '], toFolder: [true, false]
    }
    expect([...Object.keys(values), 'files']).toEqual(Object.keys(EXPORT_CHOICES))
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

describe('the files with a format of their own', () => {
  const song = () => {
    const project = new Project()
    project.apply([{ op: 'addTrack', id: 'track-1', label: 'Bass' }, { op: 'addTrack', id: 'track-2', label: 'Pad' }, { op: 'addRegion', id: 'region-1', startBeat: 0, lengthBeats: 4 }])
    return project
  }
  const files = [
    { part: 'project', source: 'mix', format: { fileType: 'flac', bitDepth: 24 } },
    { part: 'region-1', source: 'track-1', format: { sampleRate: 96000, channels: 1 } },
    // As in a new session, which is not as the rest of these are.
    { part: 'area', source: 'track-2', format: {} }
  ]

  it('come back whole from the editor graph, whatever is chosen for the rest', async () => {
    const project = song()
    project.editor.setExports({ sampleRate: 48000, bitDepth: 32, files })
    const text = writeEditor(project, { iri: IRI })
    const graph = await parseText(text, IRI)
    expect((await validator.validate(graph)).violations).toEqual([])
    const opened = song()
    opened.loadEditor(readEditor(graph, IRI))
    const byPart = list => [...list].sort((a, b) => (a.part < b.part ? -1 : 1))
    expect(byPart(opened.editor.exports.files)).toEqual(byPart(project.editor.exports.files))
    expect(opened.editor.exports).toMatchObject({ sampleRate: 48000, bitDepth: 32 })
    expect(opened.editor.exports.files.find(f => f.part === 'area').format).toMatchObject({ sampleRate: null, bitDepth: 16 })
    expect(writeEditor(opened, { iri: IRI })).toBe(text)
  })

  it('are a thing to save by themselves, and are not once there are none or what they are of is gone', () => {
    const project = song()
    project.editor.setExports({ files: [files[1]] })
    expect(project.hasEditorState).toBe(true)
    project.apply([{ op: 'removeRegion', id: 'region-1' }])
    expect(project.hasEditorState).toBe(false)
    expect(writeEditor(project, { iri: IRI })).not.toContain('export')
    project.editor.setExports({ files: [] })
    expect(project.editor.isDefault).toBe(true)
  })

  it('are dropped on opening where the session has no such region or track', () => {
    const project = song()
    project.loadEditor({ positions: new Map(), tracks: new Map(), exports: { files: [...files, { part: 'region-9', source: 'mix', format: {} }, { part: 'project', source: 'track-9', format: {} }] } })
    expect(project.editor.exports.files.map(f => f.part)).toEqual(['project', 'region-1', 'area'])
  })

  it('are refused twice for one file, without a part, and with an option that is for all of them', async () => {
    const set = list => () => song().editor.setExports({ files: list })
    expect(set([files[0], files[0]])).toThrow(/two formats for one file: project, mix/)
    expect(set([{ source: 'mix', format: {} }])).toThrow(/a part and a source/)
    expect(set([{ part: 'project', source: 'mix', format: { tailSeconds: 1 } }])).toThrow(/no such export option: tailSeconds/)
    expect(set([{ part: 'project', source: 'mix', format: { bitDepth: 20 } }])).toThrow(/bitDepth is 16, 24 or 32: 20/)
    // One that no project gives is on no project.
    const loose = await parseText(`<${IRI}#export-1> a <http://purl.org/stuff/jigdaw/ExportFile> ; <${EXPORT_TERMS[0].term}> "flac" .`, IRI)
    expect(() => readEditor(loose, IRI)).toThrow(/not on the project/)
  })
})

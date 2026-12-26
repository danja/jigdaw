// src/rdf/ExportTerms.js
//
// The term for each export option a session keeps (src/model/ExportOptions.js), on the project in the editor graph, or on one file with a format of its
// own. The writer and the reader both go
// by this list.
import { vocabulary as v } from './Vocabulary.js'

const { jig } = v

export const EXPORT_TERMS = Object.freeze([
  { option: 'fileType', term: jig.exportFileType, kind: 'string' },
  { option: 'bitDepth', term: jig.exportBitDepth, kind: 'integer' },
  { option: 'dither', term: jig.exportDither, kind: 'boolean' },
  { option: 'sampleRate', term: jig.exportSampleRate, kind: 'integer' },
  { option: 'channels', term: jig.exportChannels, kind: 'integer' },
  { option: 'normalize', term: jig.exportLevel, kind: 'string' },
  { option: 'targetLufs', term: jig.exportLoudness, kind: 'decimal' },
  { option: 'ceilingDbTP', term: jig.exportCeiling, kind: 'decimal' },
  { option: 'tailSeconds', term: jig.exportTail, kind: 'decimal' },
  { option: 'pattern', term: jig.exportNames, kind: 'string' },
  { option: 'toFolder', term: jig.exportToFolder, kind: 'boolean' }
])

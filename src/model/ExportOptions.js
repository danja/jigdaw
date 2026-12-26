// src/model/ExportOptions.js
//
// What may be chosen for an exported file, and the choices a session keeps. What is done with them is in src/engine/ExportFormat.js.

export const FILE_TYPES = Object.freeze(['wav', 'flac', 'aiff'])
export const BIT_DEPTHS = Object.freeze([16, 24, 32])
export const SAMPLE_RATES = Object.freeze([44100, 48000, 96000])
export const NORMALIZE = Object.freeze(['none', 'loudness', 'peak'])
export const MOST_TAIL_SECONDS = 30

/** What Export has always written. A `sampleRate` of null is the rate the project plays at. */
export const EXPORT_FORMAT = Object.freeze({
  fileType: 'wav', bitDepth: 16, dither: false, sampleRate: null, channels: 2, normalize: 'none', targetLufs: -14, ceilingDbTP: -1, tailSeconds: 2
})

/** The names of several files, until the person types something else. */
export const FILE_PATTERN = '$filenumber-$region-$track'
export const MOST_PATTERN = 200

/** What a file of several can be of, besides a region: all of the project, the time selection and the razor area. */
export const EXPORT_PARTS = Object.freeze(['project', 'loop', 'area'])

/**
 * What the export dialogs begin at in a new session: the format, the names, whether several files go to a folder in place of a zip, and `files`, those of
 * several with a format of their own. Each is `{ part, source, format }`: a region's id or one of EXPORT_PARTS, a track's id or 'mix', and every option but the tail.
 */
export const EXPORT_CHOICES = Object.freeze({ ...EXPORT_FORMAT, pattern: FILE_PATTERN, toFolder: false, files: Object.freeze([]) })

const between = (least, most) => value => Number.isFinite(value) && value >= least && value <= most
const RULES = {
  fileType: [value => FILE_TYPES.includes(value), `is one of ${FILE_TYPES.join(', ')}`],
  bitDepth: [value => BIT_DEPTHS.includes(value), 'is 16, 24 or 32'],
  dither: [value => typeof value === 'boolean', 'is true or false'],
  sampleRate: [value => value === null || SAMPLE_RATES.includes(value), `is one of ${SAMPLE_RATES.join(', ')}`],
  channels: [value => value === 1 || value === 2, 'is 1 or 2'],
  normalize: [value => NORMALIZE.includes(value), `is one of ${NORMALIZE.join(', ')}`],
  targetLufs: [between(-40, -5), 'is from -40 to -5 LUFS'],
  ceilingDbTP: [between(-20, 0), 'is from -20 to 0 dBTP'],
  tailSeconds: [between(0, MOST_TAIL_SECONDS), `is from 0 to ${MOST_TAIL_SECONDS} seconds`]
}

// Files are cut from one render, so they all ring out for as long.
const { tailSeconds: _forAll, ...FILE_RULES } = RULES
const { tailSeconds: _same, ...FILE_FORMAT } = EXPORT_FORMAT

/** The options that one file may have to itself, out of all of them. */
export const fileFormatOf = options => Object.fromEntries(Object.keys(FILE_FORMAT).map(name => [name, options[name]]))

const CHOICE_RULES = {
  ...RULES,
  pattern: [value => typeof value === 'string' && value.trim() !== '' && value.length <= MOST_PATTERN, `is 1 to ${MOST_PATTERN} characters`],
  toFolder: [value => typeof value === 'boolean', 'is true or false'],
  files: [Array.isArray, 'is a list']
}

function check (rules, given) {
  for (const [name, value] of Object.entries(given)) {
    if (!Object.hasOwn(rules, name)) throw new Error(`no such export option: ${name}`)
    const [allows, says] = rules[name]
    if (!allows(value)) throw new Error(`${name} ${says}: ${value}`)
  }
}

/**
 * What a person chose, kept to be offered again. Each is checked by itself: a dither kept beside 24 bits is what the dialog goes back to at 16, and is no
 * format to write a file in.
 */
export function patchExportChoices (current, patch) {
  check(CHOICE_RULES, patch)
  return { ...current, ...patch, ...(patch.files ? { files: filesWithFormats(patch.files) } : {}) }
}

/** Refuse a list of files with formats of their own that names a file twice or not at all, or gives one an option it cannot have. The options may be some of them. */
export function checkFileFormats (files) {
  const seen = new Set()
  for (const { part, source, format } of files) {
    if (![part, source].every(id => typeof id === 'string' && id !== '')) throw new Error('a file with a format of its own has a part and a source')
    const key = JSON.stringify([part, source])
    if (seen.has(key)) throw new Error(`two formats for one file: ${part}, ${source}`)
    seen.add(key)
    check(FILE_RULES, format)
  }
}

function filesWithFormats (files) {
  checkFileFormats(files)
  // The one empty list, so that a session with none is seen to be as it began.
  return files.length === 0 ? EXPORT_CHOICES.files
    : Object.freeze(files.map(({ part, source, format }) => Object.freeze({ part, source, format: Object.freeze({ ...FILE_FORMAT, ...format }) })))
}

/** The whole format from the parts given. Throws for one that is not known or is out of range, naming it. */
export function exportFormat (given = {}) {
  check(RULES, given)
  const format = { ...EXPORT_FORMAT, ...given }
  if (format.dither && format.bitDepth !== 16) throw new Error('dither is for 16 bits')
  if (format.fileType !== 'wav' && format.bitDepth === 32) throw new Error(`${format.fileType === 'flac' ? 'a FLAC' : 'an AIFF'} file is 16 or 24 bits, and 32 bit float is for WAV`)
  return format
}

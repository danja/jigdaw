// src/model/ExportOptions.js
//
// What may be chosen for an exported file, and the choices a session keeps. What is done with them is in src/engine/ExportFormat.js.

export const FILE_TYPES = Object.freeze(['wav', 'flac'])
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

/** What the export dialogs begin at in a new session: the format, the names, and whether several files go to a folder in place of a zip. */
export const EXPORT_CHOICES = Object.freeze({ ...EXPORT_FORMAT, pattern: FILE_PATTERN, toFolder: false })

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

const CHOICE_RULES = {
  ...RULES,
  pattern: [value => typeof value === 'string' && value.trim() !== '' && value.length <= MOST_PATTERN, `is 1 to ${MOST_PATTERN} characters`],
  toFolder: [value => typeof value === 'boolean', 'is true or false']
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
  return { ...current, ...patch }
}

/** The whole format from the parts given. Throws for one that is not known or is out of range, naming it. */
export function exportFormat (given = {}) {
  check(RULES, given)
  const format = { ...EXPORT_FORMAT, ...given }
  if (format.dither && format.bitDepth !== 16) throw new Error('dither is for 16 bits')
  if (format.fileType === 'flac' && format.bitDepth === 32) throw new Error('a FLAC file is 16 or 24 bits, and 32 bit float is for WAV')
  return format
}

// src/host/FileNames.js
//
// The names of rendered files, from a pattern with wildcards. The wildcards are REAPER's names for the same things.

/** Each wildcard, and what it stands for as a person reads it. */
export const WILDCARDS = Object.freeze({
  $project: 'the title',
  $region: 'the region',
  $regionnumber: 'its number',
  $track: 'the track, or Mix',
  $tracknumber: 'its number',
  $filenumber: 'the number of the file',
  $date: 'today'
})

export { FILE_PATTERN } from '../model/ExportOptions.js'

/** Text as part of a file name on any system: letters of any alphabet, digits, dots, dashes and underlines. */
export const cleanName = text => text.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '')

/** The local date, as 2026-12-26. */
export const dateName = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')

/**
 * One name for each of `files`, which are the values of the wildcards by name without the `$`, and the `ending` that goes after. `$filenumber` is counted here. A slash in
 * the pattern makes a folder, and one in a value does not. Throws for a wildcard that is not known, for a name with nothing in it, and for two
 * files with one name, as a system that ignores case would see it.
 */
export function fileNames (pattern, files) {
  const unknown = (pattern.match(/\$[a-z]*/gi) ?? []).find(w => !Object.hasOwn(WILDCARDS, w))
  if (unknown !== undefined) throw new Error(`no such wildcard: ${unknown}. There are ${Object.keys(WILDCARDS).join(', ')}`)
  const digits = Math.max(2, String(files.length).length)
  const taken = new Set()
  return files.map((values, i) => {
    const all = { ...values, filenumber: String(i + 1).padStart(digits, '0') }
    const parts = pattern.trim().split('/').map(part => cleanName(part.replace(/\$[a-z]+/g, w => all[w.slice(1)])))
    if (parts.includes('')) throw new Error(`The pattern leaves file ${i + 1} without a name.`)
    const name = `${parts.join('/')}.${values.ending}`
    const key = name.normalize('NFC').toLowerCase()
    if (taken.has(key)) throw new Error(`Two files would be called ${name}. Add $filenumber to the pattern to tell them apart.`)
    taken.add(key)
    return name
  })
}

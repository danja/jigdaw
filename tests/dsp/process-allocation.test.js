// tests/dsp/process-allocation.test.js
//
// Contract section 4.1: process() MUST NOT allocate, "including creating any
// array, object, closure or string". Stated since phase 0, and checked by
// nothing until 23 processors were found calling Object.entries(PARAM_INDEX)
// in process(), a new array of new pairs every render quantum, copied from the
// worked example people are told to copy.
//
// What this walks: process() in every plugins/*/*-processor.js on disk, tracked
// or not, so a new plugin is inside it from its first file, and every method it
// reaches through this.name(...). What it does not walk: plain functions and
// methods of other objects. It is a pattern check for the constructs that
// allocate on sight, not a proof that nothing allocates.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')

const ALLOCATING = [
  [/\bObject\.(entries|keys|values|assign|fromEntries)\(/, 'Object.entries and kin return a new array or object'],
  [/\b(Array|Float32Array|Float64Array|Uint8Array|Int32Array)\.(from|of)\(/, 'a typed or plain array factory allocates'],
  [/\bnew\s+[A-Z]\w*/, 'a constructor allocates'],
  [/\.(map|filter|slice|concat|flatMap|reduce|split|join|toString|padStart|padEnd)\(/, 'returns a new array or string'],
  [/=\s*\[/, 'an array literal allocates'],
  [/(=|\(|return|,)\s*\{\s*(\w+\s*[:,}]|\.\.\.)/, 'an object literal allocates'],
  [/(=|\(|return|,)\s*\{\s*$/, 'an object literal allocates'],
  [/=>/, 'a closure allocates'],
  [/\.\.\.\w/, 'spread allocates'],
  [/`/, 'a template literal builds a string'],
  [/\bJSON\./, 'JSON builds strings and objects']
]

// Lines allowed to allocate, by file, each with its reason: { reason, lines: [...] }.
// Each entry is the exact lines, so a new allocation in the same file still
// fails, and an entry that stops matching fails as stale. Empty since outgoing
// MIDI moved to a preallocated packed message (docs/messaging.md section 1.4):
// keep it that way rather than reach for it.
const EXEMPT = {}

/** Every processor on disk, not a list kept here. */
function processors () {
  return readdirSync(join(root, 'plugins'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .flatMap(entry => readdirSync(join(root, 'plugins', entry.name))
      .filter(name => name.endsWith('-processor.js'))
      .map(name => `plugins/${entry.name}/${name}`))
}

/** The method `name(...) {` declared in a class body, with its first line number, by brace matching. */
function methodBody (source, name, signature = '[^)]*') {
  const match = new RegExp(`\\n[ \\t]*${name}\\s*\\(${signature}\\)\\s*\\{`).exec(source)
  if (!match) return null
  let i = match.index + match[0].length
  let depth = 1
  while (depth > 0 && i < source.length) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') depth--
    i++
  }
  return { name, body: source.slice(match.index + 1, i), line: source.slice(0, match.index + 1).split('\n').length }
}

/**
 * process() and every method it reaches through this.name(...), transitively.
 * A helper called from process() runs on the audio thread in the same deadline;
 * reading process() alone missed six processors that built their outgoing MIDI
 * in a collect() helper.
 */
function audioThreadMethods (source) {
  const root = methodBody(source, 'process', '\\s*inputs[^)]*')
  if (!root) return null
  const found = [root]
  const seen = new Set(['process'])
  for (let k = 0; k < found.length; k++) {
    for (const call of found[k].body.matchAll(/\bthis\.(\w+)\s*\(/g)) {
      const name = call[1]
      if (seen.has(name)) continue
      seen.add(name)
      const method = methodBody(source, name)
      if (method) found.push(method)
    }
  }
  return found
}

function allocatingLines (source) {
  const methods = audioThreadMethods(source)
  if (!methods) return null
  const hits = []
  for (const { name, body, line } of methods) {
    body.split('\n').forEach((text, k) => {
      const code = text.replace(/\/\/.*$/, '')
      const rule = ALLOCATING.find(([pattern]) => pattern.test(code))
      if (rule) hits.push({ line: line + k, method: name, text: text.trim(), why: rule[1] })
    })
  }
  return hits
}

describe('process() allocates nothing', () => {
  const files = processors()

  it('finds the processors it is meant to guard', () => {
    // If the walk ever finds nothing, every test below passes vacuously.
    expect(files.length).toBeGreaterThan(30)
    expect(files).toContain('plugins/cascade/cascade-processor.js')
  })

  it('flags the pattern that was copied into 23 processors', () => {
    const hits = allocatingLines('class P {\n  process (inputs, outputs, parameters) {\n    for (const [name, index] of Object.entries(PARAM_INDEX)) {}\n    return true\n  }\n}')
    expect(hits.map(h => h.text)).toEqual(['for (const [name, index] of Object.entries(PARAM_INDEX)) {}'])
  })

  for (const file of files) {
    it(file, () => {
      const hits = allocatingLines(readFileSync(join(root, file), 'utf8'))
      expect(hits, `${file} has no process(inputs, ...) method this check can read`).not.toBeNull()
      const allowed = EXEMPT[file]?.lines ?? []
      const offending = hits.filter(h => !allowed.includes(h.text)).map(h => `${file}:${h.line} in ${h.method}(): ${h.text} (${h.why})`)
      expect(offending, offending.join('\n')).toEqual([])
    })
  }

  it('has no stale exemption', () => {
    const stale = []
    for (const [file, { lines }] of Object.entries(EXEMPT)) {
      if (!existsSync(join(root, file))) { stale.push(`${file} no longer exists`); continue }
      const texts = allocatingLines(readFileSync(join(root, file), 'utf8')).map(h => h.text)
      for (const line of lines) if (!texts.includes(line)) stale.push(`${file}: "${line}" no longer occurs`)
    }
    expect(stale, stale.join('\n')).toEqual([])
  })
})

// src/validate/RealtimeScan.js
//
// A static check of the constructs that allocate on sight, in process() and
// every method it reaches through this.name(...). Contract section 4.1:
// process() MUST NOT allocate, "including creating any array, object, closure
// or string". Used by tests/dsp/process-allocation.test.js over this
// repository's plugins, and by bin/check-realtime.js for anyone's.
//
// A pattern check, not a proof: it does not follow plain functions or methods
// of other objects, and a line it passes may still allocate.

export const ALLOCATING = Object.freeze([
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
])

/** The method `name(...) {` declared in a class body, with its first line number, by brace matching. */
export function methodBody (source, name, signature = '[^)]*') {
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
export function audioThreadMethods (source) {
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

export function allocatingLines (source) {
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

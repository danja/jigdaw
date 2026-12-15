// bin/check-realtime.js
//
// Does a processor allocate on the audio thread? Scans process() and every
// method it reaches through this.name(...) for the constructs that allocate on
// sight (src/validate/RealtimeScan.js), and exits non-zero naming each line.
// A pattern check, not a proof: a clean result is necessary, not sufficient.
//
// Usage:
//   node bin/check-realtime.js <processor.js | plugin-directory>...
//
// A directory is searched one level down for *-processor.js files, so
// `node bin/check-realtime.js ~/github/jig-essentials/plugins/*` checks a
// whole collection.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { allocatingLines } from '../src/validate/RealtimeScan.js'

const targets = process.argv.slice(2)
if (targets.length === 0) {
  console.error('usage: node bin/check-realtime.js <processor.js | plugin-directory>...')
  process.exit(2)
}

const files = targets.flatMap(target => {
  const path = resolve(target)
  if (!statSync(path).isDirectory()) return [path]
  return readdirSync(path).filter(name => name.endsWith('-processor.js')).map(name => join(path, name))
})
if (files.length === 0) {
  console.error('check-realtime: no *-processor.js found')
  process.exit(2)
}

let failed = false
for (const file of files) {
  const hits = allocatingLines(readFileSync(file, 'utf8'))
  if (hits === null) {
    console.log(`?? ${file}: no process(inputs, ...) method found`)
    failed = true
  } else if (hits.length === 0) {
    console.log(`ok ${file}`)
  } else {
    failed = true
    for (const hit of hits) console.log(`${file}:${hit.line} in ${hit.method}(): ${hit.text}  (${hit.why})`)
  }
}
process.exit(failed ? 1 : 0)

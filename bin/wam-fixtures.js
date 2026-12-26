// bin/wam-fixtures.js
//
// Build the container web/foreign/probe.html needs to run.
//
// The probe is a page a person opens to see one part of contract section 12 by
// itself: a container served from a service worker, and a real Web Audio Module
// imported out of it. Its input is not committed (bin/wam-containers.js says
// why), so it is a page that 404s unless somebody runs this. The probe says so
// when it is missing rather than failing at the first fetch, and this is the
// command it names. The runtime it also needs is built by bin/build-web.js.
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { missingExamples, wamContainer } from './wam-containers.js'

const PLUGIN = 'pingpongdelay'
const missing = missingExamples()
if (missing) {
  console.error(missing)
  process.exit(1)
}

const { bytes, names, integrity } = await wamContainer(PLUGIN)
await writeFile(resolve(import.meta.dirname, `../web/foreign/${PLUGIN}.wam`), bytes)

console.log(`web/foreign/${PLUGIN}.wam   ${bytes.length} bytes, ${names.length} files`)
console.log(`  ${names.join(', ')}`)
console.log(`  ${integrity}`)
console.log('')
console.log('It is built from webaudiomodules/wam-examples, which is MIT and not ours to')
console.log('commit, so it is gitignored. Open /foreign/probe.html to run the check.')

// bin/build-web.js
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const result = await build({
  // The studio page, the simple page, the Reel page and the JigEQ A/B/C comparison: four front ends over the same modules.
  entryPoints: {
    'app.bundle': resolve(root, 'web/app.js'),
    'simple.bundle': resolve(root, 'web/simple.js'),
    'reel.bundle': resolve(root, 'web/reel.js'),
    'jigeq-abc.bundle': resolve(root, 'web/jigeq-abc.js')
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outdir: resolve(root, 'web'),
  sourcemap: true,
  // See web/shims/stream.js: unreachable code paths in two RDF dependencies.
  alias: {
    stream: resolve(root, 'web/shims/stream.js'),
    util: resolve(root, 'web/shims/util.js')
  },
  logLevel: 'warning',
  metafile: true
})

// The runtime every Web Audio Module needs in the host's own worklet (contract section 12.3a), from the pinned SDK. Not
// minified or shortened: its functions are turned back into text and run in the worklet, away from the rest of the file.
const runtime = await build({
  entryPoints: [resolve(root, 'node_modules/@webaudiomodules/sdk/src/initializeWamHost.js')],
  outfile: resolve(root, 'web/foreign/wam-host.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  banner: { js: await readFile(resolve(root, 'bin/wam-host-licence.txt'), 'utf8') },
  logLevel: 'warning',
  metafile: true
})

for (const [file, { bytes }] of Object.entries({ ...result.metafile.outputs, ...runtime.metafile.outputs })) {
  if (file.endsWith('.js')) console.log(`${file}: ${(bytes / 1024).toFixed(0)} KB`)
}

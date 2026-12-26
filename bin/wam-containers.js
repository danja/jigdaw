// bin/wam-containers.js
//
// Real Web Audio Modules as containers (contract section 12.3), built from a checkout of webaudiomodules/wam-examples. They are
// somebody else's MIT code, built when they are wanted and not committed, because a vendored build artefact goes stale silently.
//
// Used by bin/wam-fixtures.js, for the page a person opens, and bin/check-wam.js, which drives Jiggy itself.
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { zip } from './bundle-core.js'

const examples = process.env.WAM_EXAMPLES ?? join(homedir(), 'wam-examples/packages')

/** Why no container can be built here, or null. */
export const missingExamples = () => existsSync(examples)
  ? null
  : `no WAM examples at ${examples}\n` +
    '  git clone --recurse-submodules https://github.com/webaudiomodules/wam-examples ~/wam-examples\n' +
    '  or set WAM_EXAMPLES to a checkout of its packages/ directory'

/** What each example is made of: its folder, and the files it fetches for itself beside the one module. */
const PLUGINS = {
  pingpongdelay: { folder: 'pingpongdelay/src', files: ['descriptor.json', 'screenshot.png'] },
  WamExample: { folder: 'WamExample/src', files: ['descriptor.json'] },
  randomnote: { folder: 'randomnote', files: ['descriptor.json', 'processor.worklet.js'] }
}

/**
 * One example as `{ bytes, names, integrity }`, bundled the way a real one is distributed: one ES module that still locates
 * itself with import.meta.url and still fetches its own files, which is what makes it a fair test of the virtual origin.
 */
export async function wamContainer (plugin) {
  const { folder, files } = PLUGINS[plugin]
  const alias = name => join(examples, name, 'src/index.js')
  const staging = await mkdtemp(join(tmpdir(), 'jiggy-wam-'))
  try {
    await build({
      entryPoints: [join(examples, folder, 'index.js')],
      outfile: join(staging, 'index.js'),
      bundle: true,
      format: 'esm',
      logLevel: 'error',
      alias: {
        '@webaudiomodules/sdk': alias('sdk'),
        '@webaudiomodules/sdk-parammgr': alias('sdk-parammgr'),
        '@webaudiomodules/api': alias('api')
      },
      loader: { '.html': 'text', '.css': 'text', '.png': 'dataurl', '.svg': 'dataurl' }
    })
    const entries = await Promise.all([
      ...files.map(async name => ({ name, bytes: await readFile(join(examples, folder, name)) })),
      readFile(join(staging, 'index.js')).then(bytes => ({ name: 'index.js', bytes }))
    ])
    const bytes = zip(entries)
    const digest = await crypto.subtle.digest('SHA-384', bytes)
    return { bytes, names: entries.map(e => e.name), integrity: `sha384-${Buffer.from(digest).toString('base64')}` }
  } finally { await rm(staging, { recursive: true, force: true }) }
}

// bin/render-video.js
import { parseArgs } from 'node:util'
import { isMain } from './is-main.js'
import { renderVideo, USAGE } from '../src/host/RenderVideo.js'

export { renderVideo }

if (isMain(import.meta.url)) {
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  try {
    const { values: { look, seed, shape }, positionals } = parseArgs({ options: { look: { type: 'string' }, seed: { type: 'string' }, shape: { type: 'string' } }, allowPositionals: true })
    if (positionals.length !== (look ? 2 : 3) || (seed && !look)) throw new Error(USAGE)
    const [wav, output] = [positionals[0], positionals.at(-1)]
    // A look takes minutes for a song, so it says where it is, on a terminal and not in a file or a pipe.
    const onProgress = look && process.stderr.isTTY ? seconds => process.stderr.write(`\r${Math.floor(seconds)} seconds drawn `) : undefined
    const made = await renderVideo({ wav, ...(look ? { look } : { image: positionals[1] }), ...(seed ? { seed: Number(seed) } : {}), ...(shape ? { shape } : {}), output, signal: controller.signal, onProgress })
    if (onProgress) process.stderr.write('\n')
    console.log(made)
  } catch (error) {
    console.error(controller.signal.aborted ? 'Video export cancelled.' : error.message)
    process.exitCode = controller.signal.aborted ? 130 : 1
  } finally {
    process.removeListener('SIGINT', stop)
  }
}

// bin/render-video.js
import { isMain } from './is-main.js'
import { renderVideo } from '../src/host/RenderVideo.js'

export { renderVideo }

if (isMain(import.meta.url)) {
  const [wav, image, output, ...extra] = process.argv.slice(2)
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  try {
    if (extra.length) throw new Error('Usage: node bin/render-video.js MIX.wav COVER.png OUTPUT.mp4')
    console.log(await renderVideo({ wav, image, output, signal: controller.signal }))
  } catch (error) {
    console.error(controller.signal.aborted ? 'Video export cancelled.' : error.message)
    process.exitCode = controller.signal.aborted ? 130 : 1
  } finally {
    process.removeListener('SIGINT', stop)
  }
}

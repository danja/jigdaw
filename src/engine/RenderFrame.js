// src/engine/RenderFrame.js
//
// A place for one offline render to run, thrown away after it. Chrome lets a page hold about 125 WebAssembly memories, of any
// size, and a finished OfflineAudioContext keeps the memory of every plugin it ran for as long as the page is there: closing the
// ports, waiting and collecting garbage all leave them (measured 2026-12-25). Taking away the document they were made in
// does not. So a render makes its context and its worklet nodes with the classes of a hidden frame, and the frame is removed.
// A foreign plugin's module is imported in the frame too, since it may compare what it is given with its own document's classes.
//
// The frame has this page's origin and holds nothing but the render's audio graph. Plugin interfaces are not for here.

/** Resolves to `{ OfflineContext, AudioWorkletNode, importModule(url), close() }`. Nothing made with them may be used after close(). */
export async function openRenderFrame (document) {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.setAttribute('aria-hidden', 'true')
  // A document of its own that has loaded, since Firefox replaces the one an empty frame begins with, and its classes with it.
  frame.srcdoc = '<!doctype html><title>Render</title><script>window.importModule = url => import(url)</script>'
  const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }))
  document.body.append(frame)
  await loaded
  const { OfflineAudioContext, AudioWorkletNode, importModule } = frame.contentWindow
  return { OfflineContext: OfflineAudioContext, AudioWorkletNode, importModule, close: () => frame.remove() }
}

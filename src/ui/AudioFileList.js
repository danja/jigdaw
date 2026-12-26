// src/ui/AudioFileList.js
//
// The Audio files dialog: every audio file of the project, those no clip plays first, since this list is the only way back to them. What is in
// the list, hearing a file and putting one on a track are web/app/AudioFiles.js.
import { formatClock } from './TimeText.js'

/** A size as a person reads it. */
export function sizeText (bytes) {
  return bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))} kB` : `${(bytes / 1e6).toFixed(1)} MB`
}

/** What is known of a file in one line. `seconds` is undefined while it is worked out, and `problem` says why it cannot be. */
export function aboutFile ({ bytes, seconds, problem, added = null, clips, tracks }, when = at => at.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) {
  return [
    problem ? `cannot be played: ${problem}` : seconds === undefined ? 'reading…' : formatClock(seconds),
    bytes === null ? 'not in the project file' : sizeText(bytes),
    ...(added ? [`added ${when(added)}`] : []),
    ...(clips > 0 ? [`${clips} clip${clips === 1 ? '' : 's'} on ${tracks.join(', ')}`] : [])
  ].join(', ')
}

/**
 * `onPlay(file)`, `onAdd(file)`, `onExport()` and `onClose()` are the buttons. Returns `{ element, draw({ files, playing, where }), say(text) }`,
 * where `files` are `{ iri, name, bytes, seconds, problem, added, clips, tracks }`, `playing` is the IRI of the one being heard, or null, and `where` says
 * where Add puts one.
 */
export function createAudioFileList (document, { onPlay, onAdd, onExport, onClose }) {
  const make = (tag, properties = {}, ...children) => {
    const made = Object.assign(document.createElement(tag), properties)
    made.append(...children)
    return made
  }
  const help = make('p', { className: 'note' })
  const status = make('p', { className: 'note' })
  status.setAttribute('role', 'status')
  const scroll = make('div', { className: 'sound-scroll' })
  const exporting = make('button', { type: 'button', id: 'audio-files-export', textContent: 'Export without unused audio', onclick: () => onExport() })
  const close = make('button', { type: 'button', id: 'audio-files-close', textContent: 'Close', onclick: () => onClose() })
  const dialog = make('dialog', { className: 'chooser', id: 'audio-files-dialog' },
    make('h2', { id: 'audio-files-title', textContent: 'Audio files' }), help, status, scroll, make('div', { className: 'consent-buttons' }, exporting, close))
  dialog.setAttribute('aria-labelledby', 'audio-files-title')
  dialog.addEventListener('cancel', () => onClose())

  function row (file, playing) {
    // The file's own name, which stays the same when the list is drawn again, so the focus finds its button.
    const button = (does, words, act) => {
      const made = make('button', { type: 'button', id: `audio-file-${does}-${encodeURIComponent(file.iri)}`, textContent: words, onclick: act })
      made.setAttribute('aria-label', `${words} ${file.name}`)
      return made
    }
    const words = make('div', { className: 'sound-words' }, make('strong', { textContent: file.name }), make('span', { className: 'sound-about', textContent: aboutFile(file) }))
    return make('li', {}, words, ...(file.problem
      ? []
      : [button('play', playing ? 'Stop' : 'Play', () => onPlay(file)), button('add', 'Add', () => onAdd(file))]))
  }

  function draw ({ files, playing, where }) {
    const unused = files.filter(f => f.clips === 0)
    const size = list => sizeText(list.reduce((sum, f) => sum + (f.bytes ?? 0), 0))
    help.textContent = files.length === 0
      ? 'This project has no audio files. Record or import some, and they are listed here.'
      : `Save keeps all of these. Add puts one ${where}.`
    const focused = document.activeElement?.id
    const top = scroll.scrollTop
    scroll.replaceChildren(...[
      ['unused', `Not used by any clip, ${size(unused)}`, unused],
      ['used', 'Used', files.filter(f => f.clips > 0)]
    ].filter(([, , list]) => list.length > 0).map(([id, words, list]) => {
      const items = make('ul', { className: 'sound-list' }, ...list.map(f => row(f, f.iri === playing)))
      items.setAttribute('aria-labelledby', `audio-files-${id}`)
      return make('section', {}, make('h3', { id: `audio-files-${id}`, textContent: words }), items)
    }))
    scroll.scrollTop = top
    exporting.hidden = unused.length === 0
    if (focused) (document.getElementById(focused) ?? close).focus({ preventScroll: true })
  }

  return { element: dialog, draw, say (text) { status.textContent = text } }
}

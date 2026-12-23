// web/app/LoadProgress.js
//
// What a person sees while a session opens: which plugin is being fetched, how many of them there are, and afterwards
// which ones did not load. Opening fetches and compiles every plugin one after another, which on a phone takes long
// enough to look like a hang, and a plugin that fails used to leave only a line in a log that the studio keeps
// collapsed, so a preset with a silent hole in it looked as if it had opened.
//
// One bar fixed to the foot of the page so it is the same on the three pages that open sessions. It is a status
// region: a screen reader announces "Loading Monochord, 2 of 4" as it changes. The progress is words and a bar, not
// the bar alone, and a failure stays until it is dismissed.

/** The name a plugin goes by while loading: the last part of its IRI, as the log already shows it. */
export function pluginName (iri) {
  try {
    const parts = new URL(iri).pathname.split('/').filter(Boolean)
    return parts[parts.length - 1] ?? iri
  } catch { return String(iri) }
}

export function createLoadProgress (doc) {
  const root = doc.createElement('div')
  root.id = 'load-progress'
  root.setAttribute('role', 'status')
  root.hidden = true
  root.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:60;display:flex;flex-wrap:wrap;align-items:center;' +
    'gap:8px 12px;padding:10px 16px;background:var(--panel);color:var(--fg);border-top:1px solid var(--line);font-size:16px'
  const text = doc.createElement('span')
  text.style.cssText = 'flex:1 1 14rem'
  const bar = doc.createElement('progress')
  bar.style.cssText = 'flex:1 1 8rem;min-width:6rem;height:1rem'
  const dismiss = doc.createElement('button')
  dismiss.type = 'button'
  dismiss.textContent = 'Dismiss'
  dismiss.style.cssText = 'min-height:44px;min-width:44px;font:inherit;color:inherit;background:var(--bg);' +
    'border:1px solid var(--line);border-radius:6px;padding:0 14px'
  dismiss.hidden = true
    const again = dismiss.cloneNode(false)
  again.textContent = 'Load again'
  again.hidden = true
  const find = dismiss.cloneNode(false)
  find.textContent = 'Find files'
  find.hidden = true
  // What is wrong, in two parts that are found out at different times: the plugins, and then the audio files.
  let plugins = null
  let sounds = null
  // Dismissed is forgotten: what comes next is not to bring it back.
  dismiss.addEventListener('click', () => { plugins = null; sounds = null; root.hidden = true })
  again.addEventListener('click', () => { const tries = [plugins?.retry, sounds?.retry]; for (const retry of tries) retry?.() })
  find.addEventListener('click', () => sounds.find())
  root.append(text, bar, find, again, dismiss)
  doc.body.append(root)

  const show = () => { root.hidden = false }

  /** Say what is wrong and offer what can be done about it, or go away when nothing is. */
  function settle () {
    bar.hidden = true
    again.hidden = !plugins?.retry && !sounds
    find.hidden = !sounds
    if (!plugins && !sounds) { root.hidden = true; return }
    show()
    dismiss.hidden = false
    text.style.color = 'var(--err-ink)'
    text.textContent = [plugins?.words, sounds?.words].filter(Boolean).join(' ')
  }

  /** The first few names, since a session can be missing a hundred files and the bar is at the foot of a phone. */
  const few = names => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '))

  return {
    element: root,

    /** A plugin is about to be fetched: `index` counts from 1 of `total`. */
    loading (iri, index, total) {
      show()
      plugins = null
      dismiss.hidden = true
      again.hidden = true
      find.hidden = true
      bar.hidden = false
      bar.max = total
      bar.value = index - 1
      text.style.color = ''
      const words = `Loading ${pluginName(iri)}, ${index} of ${total}`
      text.textContent = words
      bar.setAttribute('aria-label', words)
    },

    /**
     * Everything has been tried. A clean open goes away; a failure stays, in words, until dismissed. `missing` is the names of
     * the plugins that did not load and `retry` tries them again: their names are enough here, since the reasons are long, are often
     * the same one several times over, and are in the log and on each plugin.
     */
    finished ({ loaded, total, errors, missing = [], retry = null }) {
      const words = missing.length > 0
        ? `${loaded.size} of ${total} plugins loaded. Not loaded: ${missing.join(', ')}. ` +
          `${missing.length === 1 ? 'It keeps its place and makes' : 'They keep their places and make'} no sound until loaded.`
        : `Something went wrong: ${loaded.size} of ${total} plugins loaded. ${errors.join(' ')}`
      plugins = errors.length > 0 ? { words, retry } : null
      settle()
    },

    /** The audio files that could not be had: their `names`, `retry` to ask for them again and `find` to choose them. Null when none. */
    audio (missing) {
      const one = missing?.names.length === 1
      sounds = missing && {
        ...missing,
        words: `${one ? 'An audio file was' : `${missing.names.length} audio files were`} not found: ${few(missing.names)}. ` +
          `${one ? 'Its clips are' : 'Their clips are'} silent until ${one ? 'it is' : 'they are'} found.`
      }
      settle()
    }
  }
}

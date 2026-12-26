// web/app/Consent.js
//
// Asking a person whether a foreign plugin may run (contract section 12.4): when one is loaded, and when a session that has one is
// opened and its plugins are loaded again.

/**
 * Ask about a foreign plugin. Contract section 12.4.
 *
 * A dialog rather than confirm(), because the statements are four lines and the
 * decision is whether to run somebody else's code in this page. Modal, focus
 * moved into it, Escape and the backdrop both count as no, and the default
 * button is the refusal: a person who presses Enter without reading has
 * declined, which is the way round that costs least when it is wrong.
 */
export function askConsent (document, request) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog')
    dialog.className = 'consent'

    const heading = document.createElement('h2')
    heading.textContent = `Run ${request.label}?`
    dialog.append(heading)

    const list = document.createElement('ul')
    for (const statement of request.statements) {
      const item = document.createElement('li')
      item.textContent = statement
      list.append(item)
    }
    dialog.append(list)

    const buttons = document.createElement('div')
    buttons.className = 'consent-buttons'
    const no = document.createElement('button')
    no.type = 'button'
    no.textContent = 'Do not run it'
    const yes = document.createElement('button')
    yes.type = 'button'
    yes.className = 'danger'
    yes.textContent = 'Run it with full access'
    buttons.append(no, yes)
    dialog.append(buttons)

    let answered = false
    const done = answer => {
      if (answered) return
      answered = true
      dialog.close()
      dialog.remove()
      resolve(answer)
    }
    no.addEventListener('click', () => done(false))
    yes.addEventListener('click', () => done(true))
    // Escape fires cancel, and a dialog dismissed any other way is still a no.
    dialog.addEventListener('cancel', () => done(false))
    dialog.addEventListener('close', () => done(false))

    document.body.append(dialog)
    dialog.showModal()
    no.focus()
  })
}

/**
 * Do `load`, and where it is refused for want of consent to a foreign plugin, ask and do it again. `load` gives what
 * OpDispatcher.addPlugin does. The dispatcher hands back what a person must be asked, and this renders the statements it was
 * given rather than wording them again, because they are the thing being agreed to.
 */
export async function withConsent (document, dispatcher, load) {
  const result = await load()
  if (result.ok || result.kind !== 'consent') return result
  if (!await askConsent(document, result.request)) return { ...result, message: `${result.request.label}: not loaded` }
  dispatcher.foreignTrust.consent(result.request.iri, result.request.digest)
  return load()
}

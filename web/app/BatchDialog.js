// web/app/BatchDialog.js
import { WILDCARDS } from '../../src/host/FileNames.js'
import { MOST_PATTERN } from '../../src/model/ExportOptions.js'
import { ownFormats } from './OwnFormats.js'
import { formatFields } from './RenderProgress.js'

/**
 * What to export as several files. `parts` and `sources` are `{ id, label, chosen }`, `format` is as for the export dialog,
 * `fileFormats` are the files with a format of their own as `{ part, source, format }`, and `filesFor({ parts, sources, pattern, format, fileFormats })` gives the
 * files as `{ part, source, name }` or throws with why there are none, which is shown as it is typed.
 * `pickFolder` asks the person for a folder and resolves to it (SavePlace.js), or to null when they chose none; it is null itself where the browser has
 * no folders to give, and then nothing is said of them. `toFolder` is whether a folder is what is offered first.
 * Resolves to `{ parts, sources, pattern, format, fileFormats, place }`, `place` being the folder or null for a zip, or to null when dismissed.
 */
export function chooseBatch (document, { parts, sources, format, fileFormats, pattern, filesFor, pickFolder, toFolder }) {
  const element = (tag, properties = {}, ...children) => {
    const made = Object.assign(document.createElement(tag), properties)
    made.append(...children)
    return made
  }
  const boxes = (words, name, entries) => {
    const inputs = entries.map(({ id, chosen }) => element('input', { type: 'checkbox', name, value: id, checked: chosen }))
    return {
      inputs,
      group: element('fieldset', { className: 'render-format' }, element('legend', { textContent: words }),
        ...entries.map(({ label }, i) => element('label', {}, inputs[i], element('span', { textContent: label })))),
      chosen: () => inputs.filter(i => i.checked).map(i => i.value)
    }
  }
  const dialog = element('dialog', { className: 'chooser render-options' })
  dialog.setAttribute('aria-labelledby', 'export-batch-heading')
  const part = boxes('Parts', 'batch-part', parts)
  const source = boxes('Of', 'batch-source', sources)
  const fields = formatFields(document, format)
  fields.element.append(element('p', { textContent: 'Level is for files of the mix. A track is as it leaves its fader, so the tracks still add up.' }))

  const own = ownFormats(document, { fileFormats, common: () => ({ ...format, ...fields.read() }) })

  const typed = element('input', { type: 'text', name: 'pattern', required: true, maxLength: MOST_PATTERN, value: pattern, autocomplete: 'off', spellcheck: false })
  const wildcards = element('p', { id: 'export-batch-wildcards', textContent: `${Object.entries(WILDCARDS).map(([w, means]) => `${w} is ${means}`).join(', ')}. A slash makes a folder.` })
  const preview = element('p', { id: 'export-batch-names' })
  typed.setAttribute('aria-describedby', 'export-batch-names export-batch-wildcards')
  const naming = element('fieldset', { className: 'render-format render-names' }, element('legend', { textContent: 'Names' }), element('label', {}, 'Pattern', typed), preview, wildcards)

  const saveAs = element('select', { name: 'saveAs' }, ...[['zip', 'One zip'], ['folder', 'A folder']].map(([value, textContent]) =>
    element('option', { value, textContent, selected: (value === 'folder') === toFolder })))
  const saving = pickFolder ? [element('fieldset', { className: 'render-format' }, element('legend', { textContent: 'Save' }), element('label', {}, 'As', saveAs),
    element('p', { textContent: 'A folder is asked for next, and the files go in a new folder inside it.' }))] : []
  const status = element('p')
  status.setAttribute('role', 'status')
  const submit = element('button', { type: 'submit', textContent: 'Export files' })
  const cancel = element('button', { type: 'button', textContent: 'Cancel', onclick: () => dialog.close() })
  const form = element('form', { method: 'dialog' }, part.group, source.group, naming, fields.element, own.element, ...saving, submit, cancel, status)

  const chosen = () => ({ parts: part.chosen(), sources: source.chosen(), pattern: typed.value, format: fields.read(), fileFormats: own.read() })
  /** Show the names, or why there are none, and give back the latter. */
  function check () {
    fields.wholeProject(part.chosen().includes('project'))
    status.textContent = ''
    try {
      const files = filesFor(chosen())
      const names = files.map(f => f.name)
      own.show(files)
      preview.textContent = names.length < 4 ? names.join(', ') : `${names.length} files: ${names.slice(0, 2).join(', ')} … ${names.at(-1)}`
      return null
    } catch (error) {
      preview.textContent = error.message
      return error.message
    }
  }
  for (const input of [...part.inputs, ...source.inputs]) input.addEventListener('change', check)
  typed.addEventListener('input', check)
  fields.element.addEventListener('change', check)
  own.element.addEventListener('change', check)
  check()

  let choice = null
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const refused = check()
    if (refused) { status.textContent = refused; return }
    const answer = chosen()
    let place = null
    if (pickFolder && saveAs.value === 'folder') {
      submit.disabled = true
      try {
        // The first thing that is waited for, since the browser only opens its explorer straight from a press.
        place = await pickFolder()
      } catch (error) {
        status.textContent = `The folder cannot be used: ${error.message}`
        return
      } finally { submit.disabled = false }
      if (!place) return
    }
    choice = { ...answer, place }
    dialog.close()
  })
  dialog.append(element('h2', { id: 'export-batch-heading', textContent: 'Export several files' }), element('p', { textContent: 'One file for each part.' }), form)
  document.body.append(dialog)
  return new Promise(resolve => {
    dialog.addEventListener('close', () => { dialog.remove(); resolve(choice) }, { once: true })
    dialog.showModal()
    part.inputs[0].focus()
  })
}

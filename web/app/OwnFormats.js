// web/app/OwnFormats.js
import { fileFormatOf } from '../../src/model/ExportOptions.js'
import { formatFields } from './RenderProgress.js'

const same = (a, b) => a.part === b.part && a.source === b.source

/**
 * The group of Export several where a file is given a format of its own: a list of the files, a box that says whether the chosen one differs
 * from the rest, and then the same fields as for all of them. `fileFormats` are those to begin with, and `common()` is what a file has until then.
 * Returns `{ element, show(files), read() }`: `show` takes the files as `{ part, source, name }`, and `read` gives back the formats, also those of files not shown now.
 */
export function ownFormats (document, { fileFormats, common }) {
  let own = [...fileFormats]
  let files = []
  let fields = null
  const element = Object.assign(document.createElement('fieldset'), { className: 'render-format render-own', hidden: true })
  const legend = Object.assign(document.createElement('legend'), { textContent: 'One file by itself' })
  const list = Object.assign(document.createElement('select'), { name: 'ownFile' })
  const box = Object.assign(document.createElement('input'), { type: 'checkbox', name: 'hasOwn' })
  const row = (...children) => {
    const label = document.createElement('label')
    label.append(...children)
    return label
  }
  const said = document.createElement('p')
  element.append(legend, row('Name', list), row(box, Object.assign(document.createElement('span'), { textContent: 'In a format of its own' })), said)

  const chosen = () => files[Number(list.value)]
  const formatOf = file => own.find(f => same(f, file))?.format

  /** The fields of the chosen file, or none while it is as the rest. */
  function draw () {
    fields?.element.remove()
    fields = null
    const format = formatOf(chosen())
    box.checked = format !== undefined
    if (!format) return
    fields = formatFields(document, { ...common(), ...format }, { withLevel: chosen().source === 'mix', legend: 'Its format' })
    fields.wholeProject(false)
    fields.element.addEventListener('change', () => keep(fields.read()))
    said.before(fields.element)
  }

  function keep (changes) {
    const file = chosen()
    const format = fileFormatOf({ ...common(), ...formatOf(file), ...(file.source === 'mix' ? {} : { normalize: 'none' }), ...changes })
    own = [...own.filter(f => !same(f, file)), { part: file.part, source: file.source, format }]
  }

  list.addEventListener('change', draw)
  box.addEventListener('change', () => {
    if (box.checked) keep({})
    else own = own.filter(f => !same(f, chosen()))
    draw()
  })

  return {
    element,
    read: () => own,
    show (next) {
      const before = chosen()
      files = next
      element.hidden = false
      list.replaceChildren(...files.map((file, i) => Object.assign(document.createElement('option'), { value: String(i), textContent: file.name })))
      const at = before ? files.findIndex(f => same(f, before)) : -1
      list.children[Math.max(at, 0)].setAttribute('selected', '')
      // Drawn again only for another file, or the field being typed in would be taken away.
      if (at < 0) draw()
      const different = files.filter(formatOf)
      said.textContent = different.length === 0 ? 'Every file is as above.' : `In a format of its own: ${different.map(f => f.name).join(', ')}.`
    }
  }
}

// web/app/RenderProgress.js
import { BIT_DEPTHS, FILE_TYPES, MOST_TAIL_SECONDS, SAMPLE_RATES } from '../../src/engine/ExportFormat.js'

/**
 * A preview of the samples rendered so far, with a text equivalent for progress.
 *
 * With `by`, an agent asked for it and the person is in the middle of something else: it sits beside the page, takes neither the
 * focus nor the pointer, says whose it is and goes when it ends. The agent is told how it ended, and the log says so to the person.
 */
export function openRenderProgress (document, label, action = 'Render to audio', { cancel = null, by = null } = {}) {
  const dialog = document.createElement('dialog')
  dialog.className = by === null ? 'chooser render-progress' : 'chooser render-progress beside'
  dialog.setAttribute('aria-labelledby', 'render-heading')
  const heading = document.createElement('h2')
  heading.id = 'render-heading'
  heading.textContent = action === 'Render to audio' ? `Render ${label} to audio` : `${action} · ${label}`
  if (by !== null) heading.textContent = `${by}: ${heading.textContent}`
  heading.tabIndex = -1
  const canvas = document.createElement('canvas')
  canvas.width = 800
  canvas.height = 144
  canvas.setAttribute('aria-hidden', 'true')
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  status.textContent = action === 'Unfreeze track' ? 'Restoring plugins…' : 'Preparing offline render…'
  const done = document.createElement('button')
  done.type = 'button'
  done.textContent = 'Done'
  done.hidden = true
  done.onclick = () => dialog.close()
  const stop = document.createElement('button')
  stop.type = 'button'
  stop.textContent = 'Cancel render'
  stop.hidden = !cancel
  let cancelling = false
  function requestCancel () {
    if (!cancel || cancelling) return
    cancelling = true
    status.textContent = 'Cancelling render…'
    heading.focus()
    stop.hidden = true
    cancel()
  }
  stop.onclick = requestCancel
  dialog.addEventListener('cancel', event => {
    if (!done.hidden) return
    event.preventDefault()
    requestCancel()
  })
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  dialog.append(heading, canvas, status, stop, done)
  document.body.append(dialog)
  // show() would move the focus into it, so an agent's is opened by its attribute.
  if (by === null) { dialog.showModal(); heading.focus() } else dialog.open = true

  const drawing = canvas.getContext('2d')
  const accent = document.defaultView.getComputedStyle(canvas).color
  let percent = -1
  function draw (peaks, ratio) {
    const { width, height } = canvas
    const rendered = width * ratio
    drawing.clearRect(0, 0, width, height)
    drawing.fillStyle = accent
    drawing.fillRect(0, height / 2, rendered, 1)
    const step = width / peaks.length
    for (let i = 0; i * step < rendered; i++) {
      const amplitude = Math.min(1, peaks[i]) * (height / 2 - 2)
      drawing.fillRect(i * step, height / 2 - amplitude, step, amplitude * 2)
    }
  }

  return {
    update (peaks, ratio, waveformRatio = ratio) {
      if (cancelling) return
      draw(peaks, waveformRatio)
      const next = Math.floor(ratio * 10) * 10
      if (next !== percent) {
        percent = next
        status.textContent = `Rendering… ${percent}%`
      }
    },
    finish (message, buffer = null) {
      if (by !== null) { dialog.remove(); return }
      if (buffer) {
        const peaks = new Float32Array(400)
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
          const samples = buffer.getChannelData(channel)
          for (let i = 0; i < samples.length; i++) {
            const bin = Math.floor(i * peaks.length / samples.length)
            peaks[bin] = Math.max(peaks[bin], Math.abs(samples[i]))
          }
        }
        draw(peaks, 1)
      }
      status.textContent = message
      stop.hidden = true
      done.hidden = false
      done.focus()
    }
  }
}

/**
 * How the file is written, as a group of fields for the export dialog. `format` is what they begin at, with the `projectRate` that
 * "as the project" stands for, and `legend` what the group is called. Returns `{ element, read(), wholeProject(on) }`. A field that does nothing with what is chosen is not shown,
 * and with `withLevel` false there are none for the level, which `read()` then says nothing of.
 */
export function formatFields (document, format, { withLevel = true, legend: words = 'File' } = {}) {
  const element = document.createElement('fieldset')
  element.className = 'render-format'
  const legend = document.createElement('legend')
  legend.textContent = words
  element.append(legend)
  const row = (words, control) => {
    const label = document.createElement('label')
    label.append(words, control)
    element.append(label)
    return { control, label }
  }
  const choice = (name, words, options, chosen) => {
    const select = document.createElement('select')
    select.name = name
    for (const [value, text] of options) {
      const option = document.createElement('option')
      option.value = value
      option.textContent = text
      if (value === chosen) option.setAttribute('selected', '')
      select.append(option)
    }
    return row(words, select)
  }
  const number = (name, words, value, min, max, step) => {
    const input = document.createElement('input')
    Object.assign(input, { type: 'number', name, required: true })
    for (const [key, x] of Object.entries({ min, max, step, value })) input.setAttribute(key, x)
    return row(words, input)
  }
  const type = choice('fileType', 'Type', FILE_TYPES.map(t => [t, { wav: 'WAV', flac: 'FLAC, the same sound in a smaller file', aiff: 'AIFF, for programs that want one' }[t]]), format.fileType)
  const bits = choice('bitDepth', 'Bit depth', BIT_DEPTHS.map(n => [String(n), n === 32 ? '32 bit float' : `${n} bit`]), String(format.bitDepth))
  const box = document.createElement('input')
  Object.assign(box, { type: 'checkbox', name: 'dither', checked: format.dither })
  const dither = row('Dither, for a cleaner fade to silence', box)
  const kilohertz = hz => `${hz / 1000} kHz`
  const rate = choice('sampleRate', 'Sample rate', [['', `${kilohertz(format.projectRate)}, as the project`],
    ...SAMPLE_RATES.filter(hz => hz !== format.projectRate).map(hz => [String(hz), kilohertz(hz)])], format.sampleRate === null ? '' : String(format.sampleRate))
  const channels = choice('channels', 'Channels', [['2', 'Stereo'], ['1', 'Mono']], String(format.channels))
  const level = choice('normalize', 'Level', [['none', 'As mixed'], ['loudness', 'Set the loudness'], ['peak', 'Set the peak']], withLevel ? format.normalize : 'none')
  const target = number('targetLufs', 'Loudness, in LUFS', format.targetLufs, -40, -5, 0.5)
  const ceiling = number('ceilingDbTP', 'Highest true peak, in dBTP', format.ceilingDbTP, -20, 0, 0.1)
  const tail = number('tailSeconds', 'Time to ring out at the end, in seconds', format.tailSeconds, 0, MOST_TAIL_SECONDS, 0.5)
  let whole = true
  // A field that is not shown is not checked either, or it could stop the form with a message nobody can see.
  const show = (field, on) => { field.label.hidden = !on; field.control.disabled = !on }
  const [most, float] = ['24', '32'].map(n => [...bits.control.options].find(o => o.value === n))
  // An empty field is no number, where Number('') is 0, which may be allowed.
  const typed = ({ control }) => control.value.trim() === '' ? NaN : Number(control.value)
  const update = () => {
    // Only a WAV has float, so the most the others hold stands in for it, where the person can see it.
    float.hidden = float.disabled = type.control.value !== 'wav'
    if (float.disabled && bits.control.value === '32') most.selected = true
    show(level, withLevel)
    show(dither, bits.control.value === '16')
    show(target, level.control.value === 'loudness')
    show(ceiling, level.control.value !== 'none')
    show(tail, whole)
  }
  type.control.addEventListener('change', update)
  bits.control.addEventListener('change', update)
  level.control.addEventListener('change', update)
  update()
  return {
    element,
    wholeProject (on) { whole = on; update() },
    read () {
      const normalize = level.control.value
      const bitDepth = Number(bits.control.value)
      return {
        fileType: type.control.value, bitDepth, dither: bitDepth === 16 && box.checked, sampleRate: rate.control.value === '' ? null : Number(rate.control.value),
        channels: Number(channels.control.value),
        ...(withLevel ? { normalize } : {}),
        ...(normalize === 'loudness' ? { targetLufs: typed(target) } : {}),
        ...(normalize === 'none' ? {} : { ceilingDbTP: typed(ceiling) }),
        ...(whole ? { tailSeconds: typed(tail) } : {})
      }
    }
  }
}

/**
 * Let the person choose what to export, when a selection or region is available, and how it is written, when a `format` to begin at is
 * given. `regionId` is the region chosen to start with. Resolves to `{ scope, regionId?, format? }`, or null when dismissed.
 */
export function chooseRenderRange (document, { canLoop, canArea = false, regions, regionId = null, format = null }) {
  const dialog = document.createElement('dialog')
  dialog.className = 'chooser render-options'
  dialog.setAttribute('aria-labelledby', 'export-range-heading')
  const heading = document.createElement('h2')
  heading.id = 'export-range-heading'
  heading.textContent = format ? 'Export the mix' : 'Render mix to WAV'
  const form = document.createElement('form')
  form.method = 'dialog'
  const radio = (value, label, checked) => {
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'render-range'
    input.value = value
    input.checked = checked
    const row = document.createElement('label')
    row.append(input, label)
    form.append(row)
    return input
  }
  const choosesRange = canLoop || canArea || regions.length > 0
  const whole = choosesRange ? radio('project', 'Whole project', regionId === null) : null
  const loop = canLoop ? radio('loop', 'Time selection (loop range)', false) : null
  const area = canArea ? radio('area', 'Razor area, of the whole mix', false) : null
  const byRegion = regions.length ? radio('region', 'Named region', regionId !== null) : null
  const region = document.createElement('select')
  if (byRegion) {
    const label = document.createElement('label')
    label.className = 'render-region'
    label.append('Region to render ', region)
    for (const entry of regions) {
      const option = document.createElement('option')
      option.value = entry.id
      option.textContent = entry.label
      if (entry.id === regionId) option.setAttribute('selected', '')
      region.append(option)
    }
    region.addEventListener('change', () => { byRegion.checked = true; fields?.wholeProject(false) })
    form.append(label)
  }
  const fields = format ? formatFields(document, format) : null
  if (fields) {
    form.append(fields.element)
    fields.wholeProject(regionId === null)
    for (const input of [whole, loop, area, byRegion].filter(Boolean)) input.addEventListener('change', () => fields.wholeProject(whole.checked))
  }
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.textContent = format ? 'Export' : 'Render WAV'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  cancel.onclick = () => dialog.close()
  form.append(submit, cancel)
  let choice = null
  form.addEventListener('submit', event => {
    event.preventDefault()
    if (byRegion?.checked) choice = { scope: 'region', regionId: region.value }
    else choice = { scope: area?.checked ? 'area' : loop?.checked ? 'loop' : 'project' }
    if (fields) choice.format = fields.read()
    dialog.close()
  })
  dialog.append(heading, form)
  document.body.append(dialog)
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      dialog.remove()
      resolve(choice)
    }, { once: true })
    dialog.showModal()
    // With nothing to choose from first, Enter exports it as last time.
    ;(regionId === null && whole ? whole : submit).focus()
  })
}

/**
 * Which tracks to export as stems. `tracks` are `{ id, label, muted, whole, chosen }`. Resolves to
 * `{ trackIds, into, format }`, where `into` is 'zip' or 'project', or null when dismissed. `format` is as for the export dialog, for a zip and without a
 * level, and null for the project.
 * A track that plays into a bus says so, since choosing it and its bus puts it in the zip twice.
 */
export function chooseStems (document, tracks, format) {
  const dialog = document.createElement('dialog')
  dialog.className = 'chooser render-options'
  dialog.setAttribute('aria-labelledby', 'export-stems-heading')
  const heading = document.createElement('h2')
  heading.id = 'export-stems-heading'
  heading.textContent = 'Render stems'
  const note = document.createElement('p')
  note.id = 'export-stems-note'
  note.textContent = 'Each track on its own, before the master. The ones chosen to start with add up to the mix.'
  const form = document.createElement('form')
  form.method = 'dialog'
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.textContent = 'Render stems'
  const boxes = tracks.map(track => {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.name = 'stem'
    box.value = track.id
    box.checked = track.chosen
    const row = document.createElement('label')
    const more = [track.whole ? null : 'already in its bus', track.muted ? 'muted' : null].filter(Boolean)
    row.append(box, more.length ? `${track.label} (${more.join(', ')})` : track.label)
    form.append(row)
    return box
  })
  const where = document.createElement('fieldset')
  where.className = 'render-format'
  const legend = document.createElement('legend')
  legend.textContent = 'Put them in'
  where.append(legend)
  const [, project] = [['zip', 'A zip, a file for each track'], ['project', 'This project, as audio clips on new tracks. The originals are kept, muted.']].map(([value, words]) => {
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'stems-into'
    input.value = value
    input.checked = value === 'zip'
    const row = document.createElement('label')
    const text = document.createElement('span')
    text.textContent = words
    row.append(input, text)
    where.append(row)
    return input
  })
  form.append(where)
  const fields = formatFields(document, format, { withLevel: false })
  // Clips in the project are always whole and in float. Disabled too, so that a number in it cannot stop the form.
  where.addEventListener('change', () => { fields.element.hidden = fields.element.disabled = project.checked })
  form.append(fields.element)
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  cancel.onclick = () => dialog.close()
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  form.append(submit, cancel, status)
  let choice = null
  form.addEventListener('submit', event => {
    event.preventDefault()
    const ids = boxes.filter(box => box.checked).map(box => box.value)
    if (ids.length === 0) { status.textContent = 'Choose at least one track.'; return }
    choice = { trackIds: ids, ...(project.checked ? { into: 'project', format: null } : { into: 'zip', format: fields.read() }) }
    dialog.close()
  })
  dialog.append(heading, note, form)
  document.body.append(dialog)
  return new Promise(resolve => {
    dialog.addEventListener('close', () => { dialog.remove(); resolve(choice) }, { once: true })
    dialog.showModal()
    boxes[0].focus()
  })
}

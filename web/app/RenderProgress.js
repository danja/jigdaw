// web/app/RenderProgress.js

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

/** Let the person choose what to export when a selection or region is available. */
export function chooseRenderRange (document, { canLoop, regions }) {
  const dialog = document.createElement('dialog')
  dialog.className = 'chooser render-options'
  dialog.setAttribute('aria-labelledby', 'export-range-heading')
  const heading = document.createElement('h2')
  heading.id = 'export-range-heading'
  heading.textContent = 'Render mix to WAV'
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
  const whole = radio('project', 'Whole project', true)
  const loop = canLoop ? radio('loop', 'Time selection (loop range)', false) : null
  const byRegion = regions.length ? radio('region', 'Named region', false) : null
  const region = document.createElement('select')
  if (byRegion) {
    const label = document.createElement('label')
    label.className = 'render-region'
    label.append('Region to render ', region)
    for (const entry of regions) {
      const option = document.createElement('option')
      option.value = entry.id
      option.textContent = entry.label
      region.append(option)
    }
    region.addEventListener('change', () => { byRegion.checked = true })
    form.append(label)
  }
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.textContent = 'Render WAV'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  cancel.onclick = () => dialog.close()
  form.append(submit, cancel)
  let choice = null
  form.addEventListener('submit', event => {
    event.preventDefault()
    if (byRegion?.checked) choice = { scope: 'region', regionId: region.value }
    else choice = { scope: loop?.checked ? 'loop' : 'project' }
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
    whole.focus()
  })
}

/**
 * Which tracks to export as stems. `tracks` are `{ id, label, muted, whole, chosen }`. Resolves to the ids, or null when dismissed.
 * A track that plays into a bus says so, since choosing it and its bus puts it in the zip twice.
 */
export function chooseStems (document, tracks) {
  const dialog = document.createElement('dialog')
  dialog.className = 'chooser render-options'
  dialog.setAttribute('aria-labelledby', 'export-stems-heading')
  const heading = document.createElement('h2')
  heading.id = 'export-stems-heading'
  heading.textContent = 'Export stems'
  const note = document.createElement('p')
  note.id = 'export-stems-note'
  note.textContent = 'One WAV for each track, before the master. The ones chosen to start with add up to the mix.'
  const form = document.createElement('form')
  form.method = 'dialog'
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.textContent = 'Export stems'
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
    choice = ids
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

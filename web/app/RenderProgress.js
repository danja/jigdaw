// web/app/RenderProgress.js

/** A preview of the samples rendered so far, with a text equivalent for progress. */
export function openRenderProgress (document, label) {
  const dialog = document.createElement('dialog')
  dialog.className = 'chooser render-progress'
  dialog.setAttribute('aria-labelledby', 'render-heading')
  const heading = document.createElement('h2')
  heading.id = 'render-heading'
  heading.textContent = `Render ${label} to audio`
  heading.tabIndex = -1
  const canvas = document.createElement('canvas')
  canvas.width = 800
  canvas.height = 144
  canvas.setAttribute('aria-hidden', 'true')
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  status.textContent = 'Preparing offline render…'
  const done = document.createElement('button')
  done.type = 'button'
  done.textContent = 'Done'
  done.hidden = true
  done.onclick = () => dialog.close()
  dialog.addEventListener('cancel', event => { if (done.hidden) event.preventDefault() })
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  dialog.append(heading, canvas, status, done)
  document.body.append(dialog)
  dialog.showModal()
  heading.focus()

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
    update (peaks, ratio) {
      draw(peaks, ratio)
      const next = Math.floor(ratio * 10) * 10
      if (next !== percent) {
        percent = next
        status.textContent = `Rendering… ${percent}%`
      }
    },
    finish (message, buffer = null) {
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
      done.hidden = false
      done.focus()
    }
  }
}

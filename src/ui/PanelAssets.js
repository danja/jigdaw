// src/ui/PanelAssets.js

export function appendAssetControls (document, root, assets, scope, onLoadAsset) {
  // One file picker per jig:userReplaceable asset, after the parameters:
  // loading a different model or impulse response is a rarer action than
  // turning a knob, and the panel reads top to bottom in the order a person
  // is most likely to want it.
  let assetGrid = null
  const textAreas = new Map()
  for (const asset of assets) {
    if (!asset.userReplaceable) continue
    // Its own grid, trailing the sections: the per-section grids above are
    // owned by their ports, and an asset picker belongs to neither.
    if (!assetGrid) {
      assetGrid = document.createElement('div')
      assetGrid.className = 'controls'
      root.append(assetGrid)
    }
    const key = asset.iri.split('#').pop()

    if (asset.mediaType === 'text/plain') assetGrid.append(textControl(document, key, asset, `${scope}#${key}-text`.replace(/[^\w-]/g, '_'), onLoadAsset, textAreas))

    const row = document.createElement('div')
    row.className = 'control control-asset'

    const label = document.createElement('label')
    const id = `${scope}#${key}-asset`.replace(/[^\w-]/g, '_')
    label.setAttribute('for', id)
    label.textContent = key
    row.append(label)

    const input = document.createElement('input')
    input.type = 'file'
    input.id = id
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (file) onLoadAsset?.(key, file)
    })
    row.append(input)
    assetGrid.append(row)
  }

  return (key, text) => textAreas.get(key)?.show(text)
}

const encoder = new TextEncoder()

/**
 * The text area for a plain text asset: a label, the area, how much of the limit it uses, an Apply button and a status line.
 * Its size is counted in bytes, which is what the plugin's buffer holds, and Apply refuses what will not fit rather than
 * letting the plugin clip it without saying.
 */
function textControl (document, key, asset, id, onLoadAsset, registry) {
  const row = document.createElement('div')
  row.className = 'control control-text'

  const label = document.createElement('label')
  label.setAttribute('for', id)
  label.textContent = key
  const area = document.createElement('textarea')
  area.id = id
  area.rows = 6
  area.spellcheck = false
  area.style.cssText = 'width:100%;box-sizing:border-box;font:inherit;font-size:16px'
  const hint = document.createElement('div')
  hint.id = `${id}-hint`
  hint.className = 'control-hint'
  area.setAttribute('aria-describedby', hint.id)
  const apply = document.createElement('button')
  apply.type = 'button'
  apply.textContent = 'Apply'
  apply.style.cssText = 'min-height:44px;min-width:44px'
  const status = document.createElement('span')
  status.setAttribute('role', 'status')
  status.className = 'control-status'

  let loaded = ''
  const bytes = () => encoder.encode(area.value).length
  const limit = asset.maxBytes ?? null
  const count = () => {
    hint.textContent = limit === null ? `${bytes()} bytes` : `${bytes()} of ${limit} bytes`
    hint.classList.toggle('over', limit !== null && bytes() > limit)
  }
  area.addEventListener('input', count)

  const send = async () => {
    if (limit !== null && bytes() > limit) {
      status.textContent = `Not applied: ${bytes()} bytes is over the limit of ${limit}.`
      return
    }
    const text = area.value
    const result = await onLoadAsset?.(key, new Blob([encoder.encode(text)], { type: 'text/plain' }))
    if (result && result.ok === false) { status.textContent = `Not applied: ${result.message}`; return }
    loaded = text
    status.textContent = 'Applied.'
  }
  apply.addEventListener('click', () => { send() })
  area.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); send() }
  })

  registry.set(key, {
    show (text) {
      // Unsent typing wins over what arrives: the person is partway through writing it.
      if (area.value !== loaded && area.value !== text) {
        status.textContent = 'The plugin\'s text changed. Your edits are kept; Apply replaces it.'
        return
      }
      loaded = text
      area.value = text
      count()
    }
  })
  count()
  row.append(label, area, hint, apply, status)
  return row
}

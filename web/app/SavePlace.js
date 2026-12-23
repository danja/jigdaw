// web/app/SavePlace.js
//
// Where an export goes: a folder the person chooses in the browser's file explorer, or their downloads where the browser has no way to
// choose one (Firefox and Safari, 2026). Both save the same way, so what makes the files does not ask which it has. Nothing that is
// already in the folder is written over, and a file that was not finished is not left in it.

/** Whether `folder` has something of this name. Only "it is not there" is a no: any other refusal is the person's to hear about. */
async function holds (folder, name) {
  try {
    await folder.getFileHandle(name)
    return true
  } catch (error) {
    if (error.name === 'NotFoundError') return false
    // A folder of that name.
    if (error.name === 'TypeMismatchError') return true
    throw error
  }
}

function folderPlace (folder) {
  return {
    where: `in ${folder.name}`,
    /** `base`, or `base 2` and so on, whichever is free for every one of `endings`. */
    async free (base, endings) {
      for (let n = 1; ; n++) {
        const name = n === 1 ? base : `${base} ${n}`
        const taken = await Promise.all(endings.map(ending => holds(folder, name + ending)))
        if (!taken.includes(true)) return name
      }
    },
    /** Write `body`, a stream, as it comes, so a long video is never all in memory. */
    async save (name, body, _type, signal) {
      const file = await folder.getFileHandle(name, { create: true })
      try {
        let bytes = 0
        const counted = body.pipeThrough(new TransformStream({ transform (chunk, out) { bytes += chunk.byteLength; out.enqueue(chunk) } }))
        await counted.pipeTo(await file.createWritable(), { signal })
        return bytes
      } catch (error) {
        await folder.removeEntry(name)
        throw error
      }
    }
  }
}

function downloadPlace (download) {
  return {
    where: 'in your downloads',
    // The browser gives a second file of the same name a number itself.
    free: async base => base,
    async save (name, body, type, signal) {
      const bytes = new Uint8Array(await new Response(body).arrayBuffer())
      signal.throwIfAborted()
      download(bytes, name, type)
      return bytes.byteLength
    }
  }
}

/**
 * Ask where to save. Called straight from a press, before anything slow, since the browser opens its file explorer for nothing else.
 * Resolves with the place, or null when the person closed the explorer without choosing.
 */
export async function choosePlace (window, { download }) {
  if (!window.showDirectoryPicker) return downloadPlace(download)
  try {
    return folderPlace(await window.showDirectoryPicker({ id: 'jiggy-export', mode: 'readwrite', startIn: 'videos' }))
  } catch (error) {
    if (error.name === 'AbortError') return null
    throw error
  }
}

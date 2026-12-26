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
  const place = {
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
    },
    /**
     * Write `files`, each `{ name, bytes, type }` with a slash in a name for a folder, into a new folder called `base` or the next free name, which is
     * given back. All of them or none: when one cannot be written the new folder goes again.
     */
    async saveAll (base, files, signal) {
      const name = await place.free(base, [''])
      const made = await folder.getDirectoryHandle(name, { create: true })
      try {
        for (const file of files) {
          const path = file.name.split('/')
          const leaf = path.pop()
          let into = made
          for (const part of path) into = await into.getDirectoryHandle(part, { create: true })
          await folderPlace(into).save(leaf, new Blob([file.bytes]).stream(), file.type, signal)
        }
        return name
      } catch (error) {
        await folder.removeEntry(name, { recursive: true })
        throw error
      }
    }
  }
  return place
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

/** Whether this browser lets a page write to a folder that the person chooses. */
export const canChooseFolder = window => Boolean(window.showDirectoryPicker)

/**
 * Ask where to save. `startIn` is the folder the explorer opens on the first time: 'music', 'videos'. Called straight from a press, before anything slow, since the browser opens its file explorer for nothing else.
 * Resolves with the place, or null when the person closed the explorer without choosing.
 */
export async function choosePlace (window, { download, startIn }) {
  if (!canChooseFolder(window)) return downloadPlace(download)
  try {
    return folderPlace(await window.showDirectoryPicker({ id: 'jiggy-export', mode: 'readwrite', startIn }))
  } catch (error) {
    if (error.name === 'AbortError') return null
    throw error
  }
}

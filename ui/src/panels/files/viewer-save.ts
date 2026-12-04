import type { ModFileSave } from '@seti/mod-api'
import type { FileMeta } from '@seti/shared'
import { apiPut, RequestError } from '@/api'
import type { ViewerSave } from '@/panels/files/FileView'
import type { FileViewerEntry } from '@/panels/files/file-viewers'
import type { FileTarget } from '@/panels/files/files-api'

/** Whether the viewer saves the file itself, so Seti's editor stays out of its way. */
export const viewerSaves = (viewer: FileViewerEntry | undefined) => viewer?.saves === true

/** What the editor starts with: empty for a new file, unless the viewer writes it. */
export const firstDraft = (creating: boolean, saves: boolean) => (creating && !saves ? '' : null)

interface ViewerSaveOptions {
  taskId: string
  target: FileTarget
  dotfiles: boolean
  writable: boolean
  /** The file now holds `text` with this hash. */
  onSaved: (text: string, hash: string) => void
}

/** How a viewer that saves the file itself writes it: against a hash, null when read-only. */
function viewerSave({ taskId, target, dotfiles, writable, onSaved }: ViewerSaveOptions): ModFileSave | null {
  const { root, path } = target
  if (!writable) {
    return null
  }
  return async (text, baseHash) => {
    let meta: FileMeta
    try {
      meta = await apiPut<FileMeta>(`/tasks/${taskId}/files/text`, { root, path, text, base_hash: baseHash, dotfiles })
    } catch (e) {
      if (e instanceof RequestError && e.status === 409) {
        return null
      }
      throw e
    }
    if (meta.hash === null) {
      throw new Error(`${path} is now too large to keep editing here`)
    }
    onSaved(text, meta.hash)
    return meta.hash
  }
}

/** The hash a viewer that saves draws on, and its save. */
export const ownSave = (options: ViewerSaveOptions & { hash: string | null }): ViewerSave => ({
  hash: options.hash,
  save: viewerSave(options),
})

import type { ModDocuments } from '@seti/mod-api'
import type { ModCapabilityName, ModManifest } from '@seti/shared'
import { HttpError } from '../http.js'
import { ModDocumentFull, modDocuments } from '../store/mod-documents.js'
import { MOD_DATA_KEY_MAX } from '../store/mods.js'

function checked(key: string): string {
  if (key === '' || key.length > MOD_DATA_KEY_MAX) {
    throw new HttpError(400, `A document key is 1 to ${String(MOD_DATA_KEY_MAX)} characters`)
  }
  return key
}

/** A bundled mod's documents, with its storage capability; a refused write says why in a 413. */
export function documentsApi(manifest: ModManifest, grants: readonly ModCapabilityName[]): ModDocuments {
  const id = manifest.id
  const granted = () => {
    if (!grants.includes('storage')) {
      throw new HttpError(403, `${manifest.name} keeps no documents without the storage capability`)
    }
  }
  return {
    get: async (key) => {
      granted()
      return modDocuments.get(id, checked(key))
    },
    list: async (prefix = '') => {
      granted()
      return modDocuments.list(id, prefix)
    },
    put: async (key, text, baseHash) => {
      granted()
      try {
        return await modDocuments.put(id, checked(key), text, baseHash)
      } catch (e) {
        throw e instanceof ModDocumentFull ? new HttpError(413, e.message) : e
      }
    },
    delete: async (key) => {
      granted()
      await modDocuments.delete(id, checked(key))
    },
  }
}

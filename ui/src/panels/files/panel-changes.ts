import type { ChangedFile, CloneChanges } from '@seti/shared'
import { createContext } from 'react'
import type { AgentChangesState } from '../diff/useAgentChanges'
import type { FileTarget } from './files-api'

export const PanelChanges = createContext<{
  byPath: ReadonlyMap<string, ChangedFile>
  state: AgentChangesState
  openFile: (target: FileTarget) => void
  openDiff: (path: string | null) => void
} | null>(null)

/** A clone can be the root itself or one directory under it. */
export function changeTarget(clone: string, path: string): FileTarget {
  const index = clone.indexOf(':')
  return {
    root: index < 0 ? clone : clone.slice(0, index),
    path: index < 0 ? path : `${clone.slice(index + 1)}/${path}`,
    type: 'file',
  }
}

export function indexChanges(changes: CloneChanges | null | undefined) {
  const index = new Map<string, ChangedFile>()
  if (changes) {
    for (const file of changes.files) {
      const { root, path } = changeTarget(changes.clone, file.path)
      index.set(`${root}/${path}`, file)
    }
  }
  return index
}

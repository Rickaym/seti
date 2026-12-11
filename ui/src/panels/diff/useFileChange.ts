import type { ChangedFile, FileChange } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { changesPath, type ChangesPick } from './useAgentChanges'

interface Loaded {
  path: string
  change: FileChange | null
  error: string | null
}

export interface FileChangeState {
  change: FileChange | null
  error: string | null
  loading: boolean
}

/** One file's diff, read when picked and when its counts change, the last one kept meanwhile. */
export function useFileChange(taskId: string, pick: ChangesPick, file: ChangedFile | null): FileChangeState {
  const path = file === null ? null : changesPath(taskId, pick, file)
  const key = file === null ? null : `${path ?? ''} ${String(file.added)} ${String(file.removed)}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    if (path === null || key === null) {
      return undefined
    }
    const abort = new AbortController()
    apiGet<FileChange>(path, abort.signal)
      .then((change) => {
        setLoaded({ path, change, error: null })
      })
      .catch((e: unknown) => {
        if (!abort.signal.aborted) {
          setLoaded({ path, change: null, error: errorText(e) })
        }
      })
    return () => {
      abort.abort()
    }
  }, [path, key])
  const shown = loaded !== null && loaded.path === path ? loaded : null
  return { change: shown?.change ?? null, error: shown?.error ?? null, loading: path !== null && shown === null }
}

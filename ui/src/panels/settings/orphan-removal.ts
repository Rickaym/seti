import { ORPHANS_REMOVE_BATCH, type RemovalResult, type RemoveOrphansInput } from '@seti/shared'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { refreshStorage } from '@/hooks/useStorage'
import { toast } from '@/lib/toast'
import { bytesLabel } from '@/panels/resources/format'

export const orphanCount = (count: number) => `${String(count)} ${count === 1 ? 'orphan' : 'orphans'}`

/** How far a removal got: orphans asked about so far, of all chosen. */
export interface RemovalProgress {
  done: number
  total: number
}

function summary(result: RemovalResult, unsized: number): string {
  const freed = `${unsized > 0 ? 'at least ' : ''}${bytesLabel(result.freed_bytes)}`
  const kept = result.refused.length > 0 ? `; ${orphanCount(result.refused.length)} stayed` : ''
  return `Removed ${orphanCount(result.removed.length)}, freed ${freed}${kept}`
}

/**
 * Removes orphans in batches, each checked again by the server just before, so a large choice
 * shows progress and never waits for sizes. A failed batch stops the rest, saying how far it got.
 */
export function useOrphanRemoval(onDone: (removed: readonly string[]) => void) {
  const [progress, setProgress] = useState<RemovalProgress | null>(null)

  /** `unsized` counts the chosen folders not measured yet, so the freed bytes read as a floor. */
  const remove = async (paths: readonly string[], unsized: number) => {
    const total: RemovalResult = { removed: [], refused: [], freed_bytes: 0 }
    setProgress({ done: 0, total: paths.length })
    try {
      for (let at = 0; at < paths.length; at += ORPHANS_REMOVE_BATCH) {
        const body: RemoveOrphansInput = { paths: paths.slice(at, at + ORPHANS_REMOVE_BATCH), confirm: true }
        const result = await apiPost<RemovalResult>('/storage/orphans/remove', body)
        total.removed.push(...result.removed)
        total.refused.push(...result.refused)
        total.freed_bytes += result.freed_bytes
        setProgress({ done: Math.min(paths.length, at + ORPHANS_REMOVE_BATCH), total: paths.length })
        refreshStorage()
      }
      toast.success(summary(total, unsized))
    } catch (e) {
      const sofar = total.removed.length > 0 ? ` after removing ${orphanCount(total.removed.length)}` : ''
      toast.error(`Removal stopped${sofar}: ${errorText(e)}`)
    } finally {
      setProgress(null)
      onDone(total.removed.map((removed) => removed.path))
      refreshStorage()
    }
  }

  return { progress, remove }
}

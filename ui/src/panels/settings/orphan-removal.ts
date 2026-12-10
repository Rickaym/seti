import type { OrphanRemoval, RemoveOrphansInput } from '@seti/shared'
import { useEffect, useRef, useState } from 'react'
import { apiPost, errorText } from '@/api'
import { refreshStorage } from '@/hooks/useStorage'
import { toast } from '@/lib/toast'
import { bytesLabel } from '@/panels/resources/format'

export const orphanCount = (count: number) => `${String(count)} ${count === 1 ? 'orphan' : 'orphans'}`

const freedWords = (removal: OrphanRemoval) =>
  `${removal.unsized > 0 ? 'at least ' : ''}${bytesLabel(removal.freed_bytes)}`

/** The one line a running removal shows, such as "Removing 136: 80 done, 4 GB freed". */
export const progressWords = (removal: OrphanRemoval) =>
  `Removing ${String(removal.total)}: ${String(removal.done)} done, ${freedWords(removal)} freed`

function summary(removal: OrphanRemoval): string {
  const kept = removal.refused.length > 0 ? `; ${orphanCount(removal.refused.length)} stayed` : ''
  return `Removed ${orphanCount(removal.removed)}, freed ${freedWords(removal)}${kept}`
}

/** Tells once when a removal this page saw running finishes; one that stayed in part warns. */
function useFinishNotice(removal: OrphanRemoval | null) {
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (removal === null) {
      return
    }
    if (removal.finished_at === null) {
      seen.current = removal.started_at
      return
    }
    if (seen.current !== removal.started_at) {
      return
    }
    seen.current = null
    if (removal.refused.length > 0) {
      toast.warning(summary(removal), { description: 'Each one that stayed shows why in the list.' })
    } else {
      toast.success(summary(removal))
    }
  }, [removal])
}

/** Rows the page hides until a reading of Storage shows the removal that took them. */
interface Leaving {
  paths: ReadonlySet<string>
  /** The removal's answer to the request, once it came. */
  taken: { started_at: string; total: number } | null
}

const shows = (removal: OrphanRemoval | null, taken: Leaving['taken']) =>
  removal !== null && taken !== null && removal.started_at === taken.started_at && removal.total >= taken.total

/**
 * Starts a removal on the server, which goes on when the page closes. The chosen rows leave the
 * list at once; rows the server refuses come back with their reason, and a removal that does not
 * start puts them all back with a failure notice.
 */
export function useOrphanRemoval(removal: OrphanRemoval | null) {
  const [leaving, setLeaving] = useState<Leaving | null>(null)
  useFinishNotice(removal)
  const seen = leaving !== null && shows(removal, leaving.taken)
  if (seen) {
    setLeaving(null)
  }

  const remove = async (paths: readonly string[]) => {
    setLeaving((before) => ({ paths: new Set([...(before?.paths ?? []), ...paths]), taken: null }))
    try {
      const body: RemoveOrphansInput = { paths: [...paths], confirm: true }
      const answer = await apiPost<OrphanRemoval>('/storage/orphans/remove', body)
      setLeaving((before) =>
        before === null ? null : { ...before, taken: { started_at: answer.started_at, total: answer.total } },
      )
    } catch (e) {
      setLeaving(null)
      toast.error(`Removal did not start: ${errorText(e)}`)
    } finally {
      refreshStorage()
    }
  }

  const hidden = new Set([...(seen ? [] : (leaving?.paths ?? [])), ...(removal?.pending ?? [])])
  return { running: removal?.finished_at === null ? removal : null, hidden, remove }
}

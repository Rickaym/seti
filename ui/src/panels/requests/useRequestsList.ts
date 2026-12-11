import { requestCount, type PendingRequests } from '@seti/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { refreshKnowledgeWaiting } from '@/hooks/useKnowledgeWaiting'
import { refreshRequests } from '@/hooks/useRequests'
import { useAnswers } from '@/panels/questions/useAnswers'
import { kindCounts, requestGroups, type KindFilter } from '@/panels/requests/groups'

const unanswered = (requests: PendingRequests, gone: ReadonlySet<string>): PendingRequests => ({
  questions: requests.questions,
  access: requests.access.filter((request) => !gone.has(request.id)),
  permissions: requests.permissions.filter((request) => !gone.has(request.id)),
  notes: requests.notes.filter((note) => !gone.has(note.id)),
  shares: requests.shares,
})

/** Calls `onEmpty` once the requests that showed are all settled, however that happened. */
function useRetract(count: number, onEmpty: (() => void) | undefined) {
  const seen = useRef(false)
  useEffect(() => {
    if (count > 0) {
      seen.current = true
    } else if (seen.current) {
      seen.current = false
      onEmpty?.()
    }
  }, [count, onEmpty])
}

/**
 * The pending requests a list shows: by agent, filtered by kind, with the questions' answers, and
 * those answered here hidden until the next poll drops them.
 */
export function useRequestsList(requests: PendingRequests, onEmpty: (() => void) | undefined) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [filter, setFilter] = useState<KindFilter>('all')
  const shown = useMemo(() => unanswered(requests, gone), [requests, gone])
  const counts = kindCounts(shown)
  const kind = filter !== 'all' && counts[filter] === 0 ? 'all' : filter
  const groups = requestGroups(shown, kind)
  const answers = useAnswers(groups.flatMap((group) => group.questions))
  useRetract(requestCount(shown), onEmpty)
  const answered = useCallback((id: string) => {
    setGone((prev) => new Set([...prev, id]))
    refreshRequests()
    refreshKnowledgeWaiting()
  }, [])
  return { counts, kind, setFilter, groups, answers, answered }
}

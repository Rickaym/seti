import { NO_CLOSING_LINE } from '@seti/shared'
import { CircleCheck } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAttention } from '@/hooks/useAttention'
import { useFocusReport, useNotifications } from '@/hooks/useNotifications'
import { useNotifyScope, useWorkspaceReport } from '@/hooks/useNotifyScope'
import { useShownAgents } from '@/hooks/useShownAgents'
import { useTasks } from '@/hooks/useTasks'
import { failuresSince } from '@/lib/failure-toasts'
import { toastActions, type NoticeSubject } from '@/lib/notice-actions'
import { playSound, soundOn } from '@/lib/notify-sound'
import { navigate, type Route } from '@/lib/route'
import { toast } from '@/lib/toast'
import { turnEvents, wantedEvents, type Seen } from '@/lib/turn-events'

const FINISHED: NoticeSubject = { kind: 'finished' }

/**
 * Whether the page came back after being hidden for the away time, once: what changed since is
 * the brief's to tell, or another device already showed it, so the next list sets a new baseline.
 */
function useReturned(awayMs: number): () => boolean {
  const returned = useRef(false)
  useEffect(() => {
    let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null
    const changed = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt ??= Date.now()
        return
      }
      if (hiddenAt !== null && Date.now() - hiddenAt >= awayMs) {
        returned.current = true
      }
      hiddenAt = null
    }
    document.addEventListener('visibilitychange', changed)
    return () => {
      document.removeEventListener('visibilitychange', changed)
    }
  }, [awayMs])
  return useCallback(() => {
    const was = returned.current
    returned.current = false
    return was
  }, [])
}

/**
 * Plays one chime for the highest-priority event in a batch. Only an explicit Finished opt-in
 * raises a closing line here. FailureToasts and the pending requests queue own recovery actions.
 */
export function TurnNotices({ route }: { route: Route }) {
  const { tasks, loaded } = useTasks()
  const { settings, subscribed, status } = useNotifications()
  const { eaTasks, awayMs } = useAttention()
  const shownList = useShownAgents(route)
  useFocusReport(shownList)
  useWorkspaceReport()
  const { hears } = useNotifyScope()
  const shownKey = shownList.join(' ')
  const shown = useMemo(() => new Set(shownKey === '' ? [] : shownKey.split(' ')), [shownKey])
  const [since] = useState(() => failuresSince())
  const seen = useRef<Seen | null>(null)
  const tookReturn = useReturned(awayMs)

  useEffect(() => {
    if (!loaded || status === undefined) {
      return
    }
    if (tookReturn()) {
      seen.current = null
    }
    const { events, seen: next } = turnEvents(seen.current, tasks, since)
    seen.current = next
    const wanted = wantedEvents(events, { settings, shown, eaTasks, hears })
    for (const { task, kind } of wanted) {
      if (kind === 'finished') {
        toast(task.closing_line ?? NO_CLOSING_LINE, {
          label: 'Finished',
          icon: CircleCheck,
          at: task.updated_at,
          source: task.title,
          taskId: task.id,
          workspaceId: task.workspace_id,
          actions: toastActions(FINISHED, {
            open: () => {
              navigate('agents', task.id)
            },
          }),
        })
      }
    }
    const loudest = wanted.some((event) => event.kind === 'needs_you') ? 'needs_you' : wanted[0]?.kind
    if (loudest !== undefined && soundOn() && (document.hasFocus() || !subscribed)) {
      playSound(loudest)
    }
  }, [tasks, loaded, since, settings, status, shown, subscribed, eaTasks, hears, tookReturn])

  return null
}

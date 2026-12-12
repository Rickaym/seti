import type { AuthNotice } from '@seti/shared'
import { MonitorSmartphone, ShieldAlert } from 'lucide-react'
import { useEffect } from 'react'
import { usePolled } from '@/hooks/usePolled'
import { createDismissals, readStored, writeStored } from '@/lib/dismissals'
import { createPolledResource } from '@/lib/polled'
import { toast } from '@/lib/toast'

const POLL_MS = 30_000
const notices = createPolledResource<AuthNotice[]>('/auth/notices', POLL_MS)
const dismissed = createDismissals('seti.signin-notices.dismissed')
/** The newest notice when this browser first asked; what came before it was signed in is old news. */
const BASELINE_KEY = 'seti.signin-notices.after'
const SESSIONS_HASH = '#settings/signin'
const raised = new Set<string>()

const keyOf = (notice: AuthNotice) => `signin-notice:${notice.id}`

function baseline(list: readonly AuthNotice[]): number {
  const stored = Number(readStored(BASELINE_KEY) ?? 'NaN')
  if (Number.isSafeInteger(stored)) {
    return stored
  }
  const newest = Math.max(0, ...list.map((notice) => Number(notice.id)))
  writeStored(BASELINE_KEY, String(newest))
  return newest
}

function raise(notice: AuthNotice): void {
  const key = keyOf(notice)
  raised.add(key)
  toast.warning(notice.title, {
    id: key,
    description: notice.body,
    label: 'Sign-in',
    icon: ShieldAlert,
    at: notice.at,
    duration: Infinity,
    line: `${notice.title}: ${notice.body}`,
    action: {
      label: 'Sessions',
      icon: MonitorSmartphone,
      arms: false,
      onClick: () => {
        dismissed.dismiss([key])
        toast.dismiss(key)
        window.location.hash = SESSIONS_HASH
      },
    },
    onDismiss: () => {
      dismissed.dismiss([key])
    },
  })
}

/**
 * Shows each new passkey, paired device and first sign-in that another browser or device caused,
 * as a notice that stays until this browser dismisses it.
 */
export function useSignInNotices(): void {
  const { data } = usePolled(notices)
  useEffect(() => {
    if (data === undefined) {
      return
    }
    const after = baseline(data)
    const gone = dismissed.get()
    for (const notice of data) {
      const key = keyOf(notice)
      if (Number(notice.id) > after && !gone.has(key) && !raised.has(key)) {
        raise(notice)
      }
    }
  }, [data])
}

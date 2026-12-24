import { MAIL_THREADING_REASONS, type MailThreading } from '@seti/shared'
import { MailCheck } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { relativeTime } from '@/lib/time'
import { toast } from '@/lib/toast'

function stateText({ state, detail }: MailThreading): string {
  if (state === 'ready') {
    return 'Ready'
  }
  if (state === 'not_checked') {
    return 'Not checked'
  }
  const reason = detail?.reason ?? null
  return reason === null ? 'Not ready' : `Not ready: ${MAIL_THREADING_REASONS[reason]}`
}

function detailText({ detail }: MailThreading): string {
  if (detail === null) {
    return 'Seti has not checked the Gmail sign-in since it started.'
  }
  const scopes = detail.scopes.length === 0 ? 'none Google named' : detail.scopes.join(', ')
  return `Checked ${relativeTime(detail.checked_at)}. Scopes: ${scopes}.`
}

/** Whether the Gmail sign-in can send threaded replies, and the user's Check that finds out. */
export function ThreadedRepliesLine({
  threaded,
  onChecked,
}: {
  threaded: MailThreading
  onChecked: (next: MailThreading) => void
}) {
  const [busy, setBusy] = useState(false)
  const check = async () => {
    setBusy(true)
    try {
      onChecked(await apiPost<MailThreading>('/channels/mail-replies/check'))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
      <Hint slow text={detailText(threaded)}>
        <span className="min-w-0 text-muted-foreground" data-testid="mail-threading">
          Threaded replies: {stateText(threaded)}
        </span>
      </Hint>
      <Hint text="Asks Google which scopes the Gmail sign-in carries and whether the Gmail API answers; sends no mail">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="touch-hit relative"
          disabled={busy}
          onClick={() => void check()}
        >
          <MailCheck data-icon="inline-start" />
          Check
        </Button>
      </Hint>
    </span>
  )
}

import type { MailReplies } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'
import { SettingRow } from '../layout'

function Summary({ mail }: { mail: MailReplies }) {
  return (
    <>
      After an agent sends or replies in Gmail, Seti reads new mail in that thread every few minutes with your Gmail
      sign-in and hands it to the agent; it reads no other mail.
      {mail.on && !mail.signed_in && (
        <span className="mt-1 block text-muted-foreground" data-testid="mail-replies-sign-in">
          Seti reads nothing until the host signs in to the Gmail MCP server.
        </span>
      )}
    </>
  )
}

/** The switch that lets Seti read new mail in Gmail threads agents sent in; the user's alone. */
export function MailRepliesRow() {
  const [mail, setMail] = useState<MailReplies | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let current = true
    apiGet<MailReplies>('/channels/mail-replies')
      .then((found) => {
        if (current) {
          setMail(found)
        }
      })
      .catch((e: unknown) => toast.error(errorText(e)))
    return () => {
      current = false
    }
  }, [])

  if (mail === null) {
    return null
  }
  const set = async (on: boolean) => {
    setBusy(true)
    try {
      setMail(await apiPut<MailReplies>('/channels/mail-replies', { on }))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingRow label="Gmail" stack description={<Summary mail={mail} />}>
      <Hint text="New mail in Gmail threads agents sent in reaches those agents">
        <span className="flex min-h-11 items-center gap-2 text-xs">
          <Switch aria-label="Mail replies" checked={mail.on} disabled={busy} onCheckedChange={(on) => void set(on)} />
          Replies
        </span>
      </Hint>
    </SettingRow>
  )
}

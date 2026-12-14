import type { AuthSessionInfo } from '@seti/shared'
import { Check, LogOut, ShieldX } from 'lucide-react'
import { apiDelete, apiPost, SIGN_IN_REQUIRED } from '@/api'
import { CardNote } from '@/components/CardNote'
import { RelativeTime } from '@/components/RelativeTime'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { useBusy } from '@/hooks/useBusy'
import { withStepUp } from '@/lib/passkeys'
import { toast } from '@/lib/toast'
import { SettingsCard } from './layout'

const ROW = 'flex items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0 max-md:flex-wrap'

const signedInWith = (session: AuthSessionInfo) =>
  session.method === 'local' ? 'local token' : `passkey ${session.passkey_name ?? '(removed)'}`

function SessionRow({ session, onChange }: { session: AuthSessionInfo; onChange: () => void }) {
  const { busy, run } = useBusy()
  const end = async () => {
    if (session.current) {
      if (await run(async () => apiPost('/auth/signout', {}))) {
        window.dispatchEvent(new Event(SIGN_IN_REQUIRED))
      }
      return
    }
    if (await run(async () => withStepUp(async () => apiDelete(`/auth/sessions/${session.id}`)))) {
      toast.success(`Signed out ${session.device}`)
      onChange()
    }
  }
  return (
    <div className={ROW} data-testid="auth-session">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-center gap-2 text-sm">
          <span className="truncate">{session.device}</span>
          {session.current && (
            <span className="flex shrink-0 items-center gap-1 text-meta text-muted-foreground">
              <Check className="size-3.5" />
              This device
            </span>
          )}
        </span>
        <span className="text-meta text-muted-foreground">
          {session.host}
          {session.ip === null ? '' : ` from ${session.ip}`}, {signedInWith(session)}, signed in{' '}
          <RelativeTime iso={session.created_at} />, used <RelativeTime iso={session.last_seen_at} />
        </span>
      </div>
      <div className="flex shrink-0 max-md:basis-full max-md:justify-end">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void end()}>
          <LogOut />
          {session.current ? 'Sign out' : 'Revoke'}
        </Button>
      </div>
    </div>
  )
}

/** Every browser signed in with a passkey or the local token; each can be signed out from here. */
export function SessionsCard({ sessions, onChange }: { sessions: AuthSessionInfo[]; onChange: () => void }) {
  const { busy, run } = useBusy()
  const confirm = useConfirm()
  const others = sessions.filter((session) => !session.current).length
  const revokeOthers = async () => {
    const message = `Sign out ${String(others)} other ${others === 1 ? 'browser' : 'browsers'}?`
    const detail = 'They need a passkey or the local token to come back. Paired devices keep their keys.'
    if (!(await confirm({ message, detail, confirmLabel: 'Revoke', variant: 'destructive' }))) {
      return
    }
    if (await run(async () => withStepUp(async () => apiDelete('/auth/sessions')))) {
      toast.success('Signed out the other browsers')
      onChange()
    }
  }
  return (
    <SettingsCard
      title="Sessions"
      actions={
        others > 0 && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void revokeOthers()}>
            <ShieldX />
            Revoke others
          </Button>
        )
      }
    >
      {sessions.length === 0 ? (
        <CardNote>No browser is signed in with a passkey or the local token.</CardNote>
      ) : (
        sessions.map((session) => <SessionRow key={session.id} session={session} onChange={onChange} />)
      )}
      <CardNote>Paired phones sign in with their own keys; revoke one under Phones.</CardNote>
    </SettingsCard>
  )
}

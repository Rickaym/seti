import type { CodexStatus } from '@seti/shared'
import { ExternalLink, LogIn, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiPost } from '@/api'
import { Button } from '@/components/ui/button'
import { refreshAccountLimits, reloadAccountLimits, useAccountLimits } from '@/hooks/useAccountLimits'
import { useBusy } from '@/hooks/useBusy'
import { refreshRuntimes } from '@/hooks/useRuntimes'
import { RefreshLimits } from './AccountUsage'
import { LoginRow, NameForm } from './LoginsCard'
import { SettingRow } from './layout'

interface DeviceLogin {
  verificationUrl: string
  userCode: string
}

async function change(action: string, name?: string) {
  await apiPost(`/runtimes/codex/${action}`, name === undefined ? {} : { name })
  refreshRuntimes()
  reloadAccountLimits()
}

const actions = {
  select: async ({ id }: { id: string }) => change(`logins/${id}/select`),
  remove: async (id: string) => change(`logins/${id}/remove`),
  rename: async (id: string, name: string) => change(`logins/${id}/rename`, name),
}

function DeviceStep({ login }: { login: DeviceLogin | null }) {
  const { busy, run } = useBusy()
  return (
    <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      {login === null ? (
        <span>Sign-in pending. Cancel to request another code.</span>
      ) : (
        <>
          <Button size="sm" variant="outline" asChild>
            <a target="_blank" rel="noopener noreferrer" href={login.verificationUrl}>
              <ExternalLink />
              Open OpenAI
            </a>
          </Button>
          <span>
            Enter <code className="select-all font-semibold">{login.userCode}</code>. Keep this code private.
          </span>
        </>
      )}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => change('cancel'))}>
        <X />
        Cancel sign-in
      </Button>
    </div>
  )
}

const noLogins = (status: CodexStatus) => (status.logins?.length ?? 0) === 0

export function CodexAccount({ status }: { status: CodexStatus }) {
  const { data } = useAccountLimits()
  const { busy, run } = useBusy()
  const [adding, setAdding] = useState(false)
  const [login, setLogin] = useState<DeviceLogin | null>(null)
  const pending = status.account === 'pending'
  const own = status.settings.program !== null
  const limits = { accounts: data?.accounts.filter((row) => row.runtime === 'codex') ?? [], loaded: data !== undefined }
  const empty = noLogins(status)
  const start = (name: string) =>
    void run(async () => {
      setLogin(await apiPost<DeviceLogin>('/runtimes/codex/login', { name }))
      setAdding(false)
      refreshRuntimes()
    })
  useEffect(() => {
    if (status.account === 'connected') {
      void refreshAccountLimits().catch(() => {
        reloadAccountLimits()
      })
    } else {
      reloadAccountLimits()
    }
  }, [status.activeLogin, status.account])
  return (
    <section aria-label="ChatGPT accounts" className="border-b border-border last:border-b-0">
      <SettingRow
        label="ChatGPT accounts"
        stack
        description={
          own
            ? 'Select the Seti-managed Codex program to sign in.'
            : 'Default uses the selected login for new sessions. Assign saved logins to other profiles in Credentials.'
        }
      >
        <RefreshLimits retryAt={null} />
        {!pending && !adding && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || own || status.binary === null}
            onClick={() => {
              setAdding(true)
            }}
          >
            <LogIn />
            Log in
          </Button>
        )}
      </SettingRow>
      {status.logins?.map((row) => (
        <LoginRow
          key={row.id}
          login={row}
          active={row.id === status.activeLogin}
          limits={limits}
          reading={null}
          actions={actions}
          detail={limits.accounts.find((a) => a.login_id === row.id)?.detail ?? 'ChatGPT'}
        />
      ))}
      {!adding && !pending && empty && (
        <p className="px-3 py-2.5 text-muted-foreground">
          No saved logins yet. Log in with ChatGPT or use an OpenAI API key.
        </p>
      )}
      {pending ? (
        <DeviceStep login={login} />
      ) : (
        adding && (
          <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
            <NameForm
              label="ChatGPT login name"
              submit={start}
              icon={<LogIn />}
              busy={busy}
              onCancel={() => {
                setAdding(false)
              }}
            >
              Sign in with ChatGPT
            </NameForm>
          </div>
        )
      )}
    </section>
  )
}

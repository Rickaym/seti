import { LOGIN_NAME_MAX, type AccountLimit, type ClaudeLogin, type ClaudeLogins, type SignInStart } from '@seti/shared'
import { ArrowLeftRight, Check, ExternalLink, LogIn, Pencil, Save, Trash2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { InfoTip } from '@/components/InfoTip'
import { planName } from '@/components/account/format'
import { chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { Input } from '@/components/ui/input'
import {
  cancelSignIn,
  finishSignIn,
  removeLogin,
  renameLogin,
  saveLogin,
  startSignIn,
  switchLogin,
} from '@/hooks/useAccount'
import { useAccountLimits } from '@/hooks/useAccountLimits'
import { useBusy } from '@/hooks/useBusy'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { AccountUsage, RefreshLimits } from './AccountUsage'
import { SettingRow } from './layout'

const ROW = 'flex items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0 max-md:flex-wrap'

export function NameForm({
  label,
  initial = '',
  submit,
  icon,
  busy,
  onCancel,
  children,
}: {
  label: string
  initial?: string
  submit: (name: string) => void
  icon: ReactNode
  busy: boolean
  onCancel?: () => void
  children: string
}) {
  const [name, setName] = useState(initial)
  return (
    <form
      className="flex flex-1 items-center gap-2 max-md:basis-full"
      onSubmit={(event) => {
        event.preventDefault()
        submit(name.trim())
      }}
    >
      <Input
        aria-label={label}
        autoComplete="off"
        className="w-44 min-w-32 max-md:w-full max-md:flex-1"
        placeholder="Name"
        maxLength={LOGIN_NAME_MAX}
        value={name}
        onChange={(event) => {
          setName(event.target.value)
        }}
      />
      <Button type="submit" size="sm" disabled={busy || name.trim() === ''}>
        {icon}
        {children}
      </Button>
      {onCancel && (
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          <X />
          Cancel
        </Button>
      )}
    </form>
  )
}

function detailOf(login: Pick<ClaudeLogin, 'email' | 'organization' | 'plan'>): string {
  const plan = login.plan === null ? null : planName(login.plan)
  const parts = [login.email, login.organization, plan].filter((part) => part !== null && part !== '')
  return parts.length === 0 ? 'No account details recorded' : parts.join(', ')
}

interface Limits {
  accounts: readonly AccountLimit[]
  loaded: boolean
}

/** The in-use login's reading source and last rate limit event, which its bars do not show. */
function ReadingLine({ reading }: { reading: string | null }) {
  return reading === null ? null : (
    <span className="text-meta font-medium text-muted-foreground" data-testid="usage-source">
      {reading}
    </span>
  )
}

interface LoginRowProps {
  login: Pick<ClaudeLogin, 'id' | 'name'>
  detail: string
  actions?: {
    remove: typeof removeLogin
    rename: (id: string, name: string) => Promise<unknown>
    select: (login: Pick<ClaudeLogin, 'id' | 'name'>) => Promise<unknown>
  }
  active: boolean
  limits: Limits
  reading: string | null
}

export function LoginRow({ login, active, limits, reading, detail, actions }: LoginRowProps) {
  const confirm = useConfirm()
  const { busy, run } = useBusy()
  const [renaming, setRenaming] = useState(false)

  const remove = async () => {
    const message = `Remove the saved login ${login.name}? Seti forgets its tokens; log in to it again to bring it back.`
    if (await confirm({ message, confirmLabel: 'Remove', variant: 'destructive' })) {
      await run(async () => (actions?.remove ?? removeLogin)(login.id))
    }
  }

  return (
    <div className={ROW} data-testid="saved-login" data-active={active}>
      <div className="grid min-w-0 flex-1 gap-0.5">
        {renaming ? (
          <NameForm
            label={`New name for ${login.name}`}
            initial={login.name}
            busy={busy}
            icon={<Save />}
            submit={(name) => {
              void run(async () => (actions?.rename ?? renameLogin)(login.id, name)).then((done) => {
                setRenaming(!done)
              })
            }}
            onCancel={() => {
              setRenaming(false)
            }}
          >
            Save
          </NameForm>
        ) : (
          <span className="flex min-w-0 items-center gap-2 text-sm">
            <span className={cn('truncate', active && 'font-semibold')}>{login.name}</span>
            {active && (
              <span className="flex shrink-0 items-center gap-1 text-meta text-success">
                <Check className="size-3.5" />
                In use
              </span>
            )}
          </span>
        )}
        <span className="truncate text-muted-foreground">{detail}</span>
        <AccountUsage
          name={login.name}
          loaded={limits.loaded}
          account={limits.accounts.find((account) => account.login_id === login.id)}
        />
        {active && <ReadingLine reading={reading} />}
      </div>
      {!renaming && (
        <div className="flex shrink-0 items-center gap-1 max-md:basis-full max-md:justify-end">
          {!active && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run(async () => (actions?.select ?? switchLogin)(login))}
            >
              <ArrowLeftRight />
              Use
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setRenaming(true)
            }}
          >
            <Pencil />
            Rename
          </Button>
          <Hint text={active && !actions ? 'Switch to another login before removing this one' : undefined}>
            <span className="inline-flex">
              <Button size="sm" variant="ghost" disabled={busy || (active && !actions)} onClick={() => void remove()}>
                <Trash2 />
                Remove
              </Button>
            </span>
          </Hint>
        </div>
      )}
    </div>
  )
}

const unsavedOf = (limits: Limits) =>
  limits.accounts.find((account) => account.runtime === 'claude' && account.in_use && account.login_id === null)

function UnsavedRow({ email, limits, reading }: { email: string | null; limits: Limits; reading: string | null }) {
  const { busy, run } = useBusy()
  return (
    <div className={cn(ROW, 'flex-wrap bg-warning/10')} data-testid="unsaved-login">
      <div className="grid min-w-0 flex-1 basis-56 gap-1">
        <p>
          Claude Code is logged in to <span className="font-semibold">{email ?? 'an account'}</span>, which Seti has not
          saved. Name it to keep it.
        </p>
        <AccountUsage name={email ?? 'Current login'} loaded={limits.loaded} account={unsavedOf(limits)} />
        <ReadingLine reading={reading} />
      </div>
      <NameForm
        label="Current login name"
        busy={busy}
        icon={<Save />}
        submit={(name) => {
          void run(async () => {
            const login = await saveLogin(name)
            toast.success(`Saved ${login.name}`)
          })
        }}
      >
        Save
      </NameForm>
    </div>
  )
}

function AddLogin({ onDone }: { onDone: () => void }) {
  const { busy, run } = useBusy()
  const [started, setStarted] = useState<SignInStart | null>(null)
  const [code, setCode] = useState('')

  const cancel = () => {
    if (started !== null) {
      void cancelSignIn(started.id).catch(() => undefined)
    }
    onDone()
  }

  if (started === null) {
    return (
      <div className={cn(ROW, 'flex-wrap')}>
        <p className="min-w-0 flex-1 basis-56">Name the login, then log in to its account on claude.ai.</p>
        <NameForm
          label="New login name"
          busy={busy}
          icon={<LogIn />}
          submit={(name) => {
            void run(async () => {
              setStarted(await startSignIn(name))
            })
          }}
          onCancel={onDone}
        >
          {busy ? 'Starting...' : 'Start'}
        </NameForm>
      </div>
    )
  }

  const finish = () => {
    void run(async () => {
      const { login, created } = await finishSignIn(started.id, code.trim())
      toast.success(created ? `Saved ${login.name}` : `Updated ${login.name}`, {
        description: created ? 'Switch to it whenever you like.' : 'That account was already saved.',
      })
      onDone()
    })
  }

  return (
    <div className={cn(ROW, 'flex-col items-stretch')}>
      <ol className="grid list-decimal gap-1 pl-4">
        <li>
          <a
            href={started.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
          >
            Open the login page
            <ExternalLink className="size-3.5" />
          </a>{' '}
          and log in to the account you want to add.
        </li>
        <li>Copy the code the page shows and paste it here.</li>
      </ol>
      <form
        className="flex items-center gap-2 max-md:flex-wrap"
        onSubmit={(event) => {
          event.preventDefault()
          finish()
        }}
      >
        <Input
          aria-label="Login code"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 font-mono"
          placeholder="Paste the code"
          value={code}
          onChange={(event) => {
            setCode(event.target.value)
          }}
        />
        <Button type="submit" size="sm" disabled={busy || code.trim() === ''}>
          <Check />
          {busy ? 'Checking...' : 'Finish'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={cancel} disabled={busy}>
          <X />
          Cancel
        </Button>
      </form>
    </div>
  )
}

/** The saved Claude logins with their usage, the one Claude Code uses, and adding another. */
export function LoginsCard({ logins, reading }: { logins: ClaudeLogins; reading: string | null }) {
  const [adding, setAdding] = useState(false)
  const { data } = useAccountLimits()
  const limits: Limits = { accounts: data?.accounts ?? [], loaded: data !== undefined }
  const { accounts, active_id: activeId, unsaved } = logins
  const signedOut = activeId === null && unsaved === null
  return (
    <section aria-label="Saved logins" className="border-b border-border last:border-b-0">
      <SettingRow
        label="Saved logins"
        stack
        description={
          <span className="inline-flex items-center gap-1.5">
            One in use at a time; agents move at their next turn.
            <InfoTip
              label="About saved logins"
              text={
                <>
                  Switch here, from the account item in the status bar ({chordLabel(CHORDS.switchLogin)}) or with
                  Ctrl+K. Agent credentials hold no Claude login, so every agent uses this one, except that sandboxed
                  agents use the Claude token in Credentials when one is set.
                </>
              }
            />
          </span>
        }
      >
        <RefreshLimits retryAt={data?.retry_at ?? null} />
        {!adding && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setAdding(true)
            }}
          >
            <LogIn />
            Log in
          </Button>
        )}
      </SettingRow>
      {unsaved !== null && <UnsavedRow email={unsaved.email} limits={limits} reading={reading} />}
      {signedOut && accounts.length > 0 && (
        <p className={cn(ROW, 'text-muted-foreground')}>
          Claude Code is logged out. Use a saved login to log it back in.
        </p>
      )}
      {accounts.map((login) => (
        <LoginRow
          detail={detailOf(login)}
          key={login.id}
          login={login}
          active={login.id === activeId}
          limits={limits}
          reading={reading}
        />
      ))}
      {accounts.length === 0 && unsaved === null && !adding && (
        <p className={cn(ROW, 'text-muted-foreground')}>
          No saved logins yet. Log in here, or log in with claude in a terminal and save the login here.
        </p>
      )}
      {adding && (
        <AddLogin
          onDone={() => {
            setAdding(false)
          }}
        />
      )}
    </section>
  )
}

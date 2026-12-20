import type { CodexStatus } from '@seti/shared'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { refreshRuntimes } from '@/hooks/useRuntimes'
import { toast } from '@/lib/toast'
import { SettingRow } from './layout'

interface DeviceLogin {
  verificationUrl: string
  userCode: string
}

type Change = (action: string, name?: string) => Promise<boolean>

function LoginRow({
  id,
  name,
  active,
  busy,
  change,
}: {
  id: string
  name: string
  active: boolean
  busy: boolean
  change: Change
}) {
  const [edit, setEdit] = useState<'rename' | 'remove' | null>(null)
  const [label, setLabel] = useState(name)
  const save = async (action: string) => {
    if (await change(`logins/${id}/${action}`, action === 'rename' ? label : undefined)) {
      setEdit(null)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {edit === 'rename' ? (
        <Input
          aria-label="New login name"
          className="w-40"
          maxLength={40}
          value={label}
          onChange={(event) => {
            setLabel(event.target.value)
          }}
        />
      ) : (
        <span className="break-all">
          {name}
          {active ? ' (active)' : ''}
        </span>
      )}
      {edit === null ? (
        <>
          {!active && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void save('select')}>
              Use
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setEdit('rename')
            }}
          >
            Rename
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setEdit('remove')
            }}
          >
            Remove
          </Button>
        </>
      ) : (
        <>
          {edit === 'remove' && <span>Sessions using this login will lose access.</span>}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(edit)}>
            {edit === 'rename' ? 'Save' : 'Confirm removal'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setEdit(null)
            }}
          >
            Cancel
          </Button>
        </>
      )}
    </div>
  )
}

export function CodexAccount({ status }: { status: CodexStatus }) {
  const [login, setLogin] = useState<DeviceLogin | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = status.account === 'pending'
  const own = status.settings.program !== null
  const change: Change = async (action, label) => {
    setBusy(true)
    try {
      const reply = await apiPost<DeviceLogin>(`/runtimes/codex/${action}`, label === undefined ? {} : { name: label })
      setLogin(action === 'login' ? reply : null)
      setName('')
      refreshRuntimes()
      return true
    } catch (e) {
      toast.error(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const hint =
    'New sessions on the default credential use the active ChatGPT plan before any API key. Existing sessions keep their login.'
  return (
    <SettingRow
      label="ChatGPT accounts"
      stack
      description={own ? 'Select the Seti-managed Codex program to use ChatGPT sign-in.' : hint}
    >
      <div className="flex flex-col gap-3">
        {status.logins?.map((row) => (
          <LoginRow
            key={row.id}
            {...row}
            busy={busy || pending}
            active={row.id === status.activeLogin}
            change={change}
          />
        ))}
        {pending ? (
          <div className="flex flex-col items-start gap-2">
            {login !== null ? (
              <p>
                Enter <code className="select-all font-semibold">{login.userCode}</code> on the{' '}
                <a className="underline" target="_blank" rel="noopener noreferrer" href={login.verificationUrl}>
                  OpenAI sign-in page
                </a>
                . Keep this code private.
              </p>
            ) : (
              <p>Sign-in pending. Cancel to request another code.</p>
            )}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void change('cancel')}>
              Cancel sign-in
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="w-40"
              aria-label="Login name"
              placeholder="Login name"
              maxLength={40}
              value={name}
              onChange={(e) => {
                setName(e.target.value)
              }}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={busy || own || status.binary === null || name.trim() === ''}
              onClick={() => void change('login', name)}
            >
              Sign in with ChatGPT
            </Button>
          </div>
        )}
      </div>
    </SettingRow>
  )
}

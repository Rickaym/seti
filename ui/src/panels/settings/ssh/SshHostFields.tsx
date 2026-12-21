import {
  SSH_OPTION_NAMES,
  sshHostFields,
  type SshAuth,
  type SshHost,
  type SshOption,
  type SshStatus,
} from '@seti/shared'
import { Plus, Save, X } from 'lucide-react'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { OptionSelect } from '@/components/OptionSelect'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import { toast } from '@/lib/toast'
import { SettingRow, SettingsCard } from '../layout'
import { KeyPicker } from './KeyPicker'
import { keyChoice, keyChosen, resolveKey, type KeyChoice } from './key-choice'
import { loginBody, loginState } from './login'
import { FreshConnection, LoginChoice, PasswordField, RefusedLine } from './login-fields'

const NO_JUMP = ''

/** Picks the host to connect through first, or none; a host cannot jump through itself. */
export function JumpSelect({
  alias,
  hosts,
  value,
  onChange,
}: {
  alias: string
  hosts: readonly SshHost[]
  value: string | null
  onChange: (jump: string | null) => void
}) {
  return (
    <OptionSelect
      label="Jump host"
      className="w-56 max-md:w-full"
      value={value ?? NO_JUMP}
      choices={[
        { value: NO_JUMP, label: 'None, connect directly' },
        ...hosts.filter((host) => host.alias !== alias).map((host) => ({ value: host.alias, label: host.alias })),
      ]}
      onChange={(next) => {
        onChange(next === NO_JUMP ? null : next)
      }}
    />
  )
}

function OptionRow({
  option,
  index,
  onChange,
  onRemove,
}: {
  option: SshOption
  index: number
  onChange: (next: SshOption) => void
  onRemove: () => void
}) {
  const label = `Option ${String(index + 1)}`
  return (
    <li className="flex flex-wrap items-center gap-2">
      <OptionSelect
        label={`${label} name`}
        className="w-56 max-md:w-full"
        value={option.name}
        choices={SSH_OPTION_NAMES.map((name) => ({ value: name, label: name }))}
        onChange={(name) => {
          onChange({ ...option, name })
        }}
      />
      <Input
        aria-label={`${label} value`}
        autoComplete="off"
        className="w-40 font-mono max-md:flex-1"
        value={option.value}
        onChange={(event) => {
          onChange({ ...option, value: event.target.value })
        }}
      />
      <Button size="icon-xs" variant="ghost" aria-label={`Remove ${option.name}`} onClick={onRemove}>
        <X />
      </Button>
    </li>
  )
}

interface Form {
  hostname: string
  port: string
  user: string
  jump: string | null
  options: SshOption[]
  fresh_connection: boolean
}

const toForm = (host: SshHost): Form => ({
  hostname: host.hostname,
  port: String(host.port),
  user: host.user,
  jump: host.jump,
  options: host.options,
  fresh_connection: host.fresh_connection ?? false,
})

const sameForm = (a: Form, b: Form) => JSON.stringify(a) === JSON.stringify(b)

/** Whether a save changes where ssh goes or how it logs in, so the host wants checking again. */
const reachChanged = (before: Form, after: Form, loginChanged: boolean) =>
  loginChanged || (['hostname', 'port', 'user', 'jump'] as const).some((field) => before[field] !== after[field])

/** Host fields checked before a new key is made, so a bad host name makes no stray key. */
const hostOnly = sshHostFields.omit({ auth: true, key_id: true, password: true })

/**
 * How ssh logs in to a host: its key or password first, then address, port, user, jump host and
 * safe options. `onSaved` hears whether the save changed the login, to check the host again.
 */
export function HostFactsCard({
  host,
  status,
  onUpdate,
  onSaved,
}: {
  host: SshHost
  status: SshStatus
  onUpdate: (next: SshStatus) => void
  onSaved: (recheck: boolean) => void
}) {
  const [form, setForm] = useState<Form>(() => toForm(host))
  const [choice, setChoice] = useState<KeyChoice>(() => keyChoice(host.key_id))
  const [auth, setAuth] = useState<SshAuth>(host.auth)
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const saved = host.auth === 'password'
  const { changed: loginChanged, ready } = loginState(host, auth, password, {
    id: choice.keyId,
    chosen: keyChosen(choice),
  })
  const dirty = loginChanged || !sameForm(form, toForm(host))
  useLeaveGuard(dirty)
  const patch = (next: Partial<Form>) => {
    setForm((prev) => ({ ...prev, ...next }))
  }
  const setOption = (index: number, next: SshOption | null) => {
    patch({
      options: next === null ? form.options.filter((_, at) => at !== index) : form.options.with(index, next),
    })
  }
  const save = async () => {
    const parsed = hostOnly.safeParse(form)
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Check the host')
      return
    }
    const login = loginBody(auth, password, saved)
    if (!login.ok) {
      toast.error(login.problem)
      return
    }
    setSaving(true)
    try {
      const keyId = auth === 'key' ? await resolveKey(choice) : null
      if (keyId !== null) {
        setChoice(keyChoice(keyId))
      }
      const body = { ...parsed.data, ...login.body, ...(keyId === null ? {} : { key_id: keyId }) }
      const next = await apiPut<SshStatus>(`/ssh/hosts/${host.alias}`, body)
      setPassword('')
      toast.success(`${host.alias} saved`)
      onSaved(reachChanged(toForm(host), form, loginChanged))
      onUpdate(next)
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setSaving(false)
    }
  }
  const unused = SSH_OPTION_NAMES.find((name) => !form.options.some((option) => option.name === name))
  return (
    <SettingsCard
      title="Connection"
      actions={
        <Button size="sm" onClick={() => void save()} disabled={!dirty || saving || !ready}>
          <Save />
          {saving ? 'Saving...' : 'Save'}
        </Button>
      }
    >
      <SettingRow
        label="Login"
        stack
        description={
          auth === 'key'
            ? 'Every host logs in as one user with one key or password.'
            : 'Seti logs in outside the sandbox. Agents never see the password.'
        }
      >
        <div className="flex w-72 flex-col gap-2 max-md:w-full">
          <LoginChoice value={auth} onChange={setAuth} />
          {host.login_refused !== null && auth === 'password' && <RefusedLine refusal={host.login_refused} />}
          {auth === 'key' ? (
            <KeyPicker keys={status.keys} choice={choice} carried={host.key_id === null} onChange={setChoice} />
          ) : (
            <PasswordField value={password} saved={saved} onChange={setPassword} />
          )}
          {auth === 'password' && (
            <FreshConnection
              value={form.fresh_connection}
              onChange={(fresh_connection) => {
                patch({ fresh_connection })
              }}
            />
          )}
        </div>
      </SettingRow>
      <SettingRow label="Host name" stack description="A DNS name or IPv4 address, without user or port.">
        <Input
          aria-label="Host name"
          autoComplete="off"
          className="w-56 font-mono max-md:w-full"
          value={form.hostname}
          onChange={(event) => {
            patch({ hostname: event.target.value })
          }}
        />
      </SettingRow>
      <SettingRow label="User" stack>
        <Input
          aria-label="User"
          autoComplete="off"
          className="w-56 font-mono max-md:w-full"
          value={form.user}
          onChange={(event) => {
            patch({ user: event.target.value })
          }}
        />
      </SettingRow>
      <SettingRow label="Port" stack>
        <Input
          aria-label="Port"
          inputMode="numeric"
          className="w-24 font-mono max-md:w-full"
          value={form.port}
          onChange={(event) => {
            patch({ port: event.target.value })
          }}
        />
      </SettingRow>
      <SettingRow label="Jump host" stack description="Connect through this host first, with its own user and login.">
        <JumpSelect
          alias={host.alias}
          hosts={status.hosts}
          value={form.jump}
          onChange={(jump) => {
            patch({ jump })
          }}
        />
      </SettingRow>
      <div className="space-y-2 px-3 py-3">
        <div className="text-sm font-medium">SSH options</div>
        <p className="text-muted-foreground">
          Keepalives, timeouts and algorithms only. Seti refuses options that run commands, forward connections or read
          files, and sets host key checks itself.
        </p>
        {form.options.length > 0 && (
          <ul aria-label="SSH options" className="space-y-2">
            {form.options.map((option, index) => (
              <OptionRow
                key={index}
                option={option}
                index={index}
                onChange={(next) => {
                  setOption(index, next)
                }}
                onRemove={() => {
                  setOption(index, null)
                }}
              />
            ))}
          </ul>
        )}
        {unused !== undefined && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              patch({ options: [...form.options, { name: unused, value: '' }] })
            }}
          >
            <Plus />
            Option
          </Button>
        )}
      </div>
    </SettingsCard>
  )
}

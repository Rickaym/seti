import { VALUE_PLACEHOLDER, type Connection, type ModDetail } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingSwitch } from '@/components/SettingSwitch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTasks } from '@/hooks/useTasks'
import { SettingRow, SettingsCard } from '../layout'
import { AddSlackConnection } from './AddSlackConnection'
import type { Save } from './use-mod-settings-save'

function slackConnection(row: Connection) {
  return (
    row.kind === 'key' &&
    !row.body &&
    row.hosts.length === 1 &&
    row.hosts[0] === 'slack.com' &&
    row.header?.name.toLowerCase() === 'authorization' &&
    row.header.template === `Bearer ${VALUE_PLACEHOLDER}` &&
    row.missing.length === 0 &&
    row.profiles.length === 0 &&
    row.pollers.length === 0
  )
}

function channelId(input: string) {
  const value = input.trim()
  const id = /^https:\/\/[\w-]+\.slack\.com\/archives\/([^/?#]+)(?:[/?#]|$)/u.exec(value)?.[1] ?? value
  return /^[CDG][A-Z0-9]{8,20}$/u.test(id) ? id : ''
}

function accountRevision(accounts: Connection[], connection: string) {
  return (
    accounts.find((row) => row.id === connection)?.slots.find((slot) => slot.slot === 'value' && slot.set)
      ?.updated_at ?? ''
  )
}

export function SlackSettings({ detail, save }: { detail: ModDetail; save: Save }) {
  const { tasks } = useTasks()
  const [saving, setSaving] = useState(false)
  const update = (settings: Record<string, unknown>, clear = false) => {
    if (saving) {
      return
    }
    setSaving(true)
    save({ settings }, (saved) => {
      setSaving(false)
      if (saved && clear) {
        setInput('')
      }
    })
  }
  const [accounts, setAccounts] = useState<Connection[]>([])
  const [error, setError] = useState('')
  const [agent, setAgent] = useState('')
  const [input, setInput] = useState('')
  useEffect(() => {
    let live = true
    apiGet<Connection[]>('/connections').then(
      (rows) => {
        if (live) {
          setAccounts(rows.filter(slackConnection))
        }
      },
      (e: unknown) => {
        if (live) {
          setError(errorText(e))
        }
      },
    )
    return () => {
      live = false
    }
  }, [])
  const setting = (key: string) => {
    const value = detail.settings.find((s) => s.key === key)?.value
    return typeof value === 'string' ? value : ''
  }
  const history = detail.settings.some((s) => s.key === 'history' && s.value === true)
  const files = detail.settings.find((s) => s.key === 'files')?.value === true
  const connection = setting('connection')
  const grants = setting('grants')
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean)
  const agents = tasks.filter((task) => task.seti_control !== 'off')
  const channel = channelId(input)
  const stamp = accountRevision(accounts, connection)
  const pair = `${agent}/${channel}/${connection}/${stamp}`
  const next = [...grants, pair].join(',')
  const ready = stamp !== ''
  return (
    <fieldset disabled={saving} aria-busy={saving} className="min-w-0">
      <SettingsCard title="Slack thread access">
        <SettingRow
          label="Connection"
          stack
          description={
            <>
              Add a dedicated Slack token or select an existing key. Switching connections clears the channel grants
              below and turns off channel history and downloads.
            </>
          }
        >
          <OptionSelect
            label="Slack connection"
            value={connection}
            choices={[
              { value: '', label: 'Disconnected' },
              ...accounts.map((row) => ({ value: row.id, label: row.name })),
              ...(!ready && connection !== ''
                ? [{ value: connection, label: 'Unavailable connection', disabled: true }]
                : []),
            ]}
            onChange={(value) => {
              if (value !== connection) {
                update({ connection: value, grants: '', files: false, history: false })
              }
            }}
          />
          <AddSlackConnection
            onCreated={(row) => {
              setAccounts((rows) => [...rows, row])
              if (connection === '') {
                update({ connection: row.id, grants: '', files: false, history: false })
              }
            }}
          />
          {error !== '' && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </SettingRow>
        {grants.map((grant) => {
          const [id, room, account, revision] = grant.split('/')
          const name = tasks.find((task) => task.id === id)?.title ?? id
          return (
            <SettingRow
              key={grant}
              label={name ?? grant}
              description={
                ready && account === connection && revision === stamp
                  ? (room ?? grant)
                  : `${room ?? grant} (inactive, revoke and grant again)`
              }
            >
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  update({ grants: grants.filter((g) => g !== grant).join(',') })
                }}
              >
                Revoke
              </Button>
            </SettingRow>
          )
        })}
        <SettingRow
          label="Grant read access"
          stack
          description="Choose an agent with Seti control. It can read any thread in this conversation and find its matching follows."
        >
          <div className="flex flex-wrap gap-2">
            <OptionSelect
              label="Slack agent"
              placeholder="Choose agent"
              value={agent}
              choices={agents.map((task) => ({ value: task.id, label: task.title }))}
              onChange={setAgent}
            />
            <Input
              aria-label="Slack channel"
              className="min-w-40 flex-1"
              placeholder="Channel ID or message link"
              value={input}
              onChange={(e) => {
                setInput(e.target.value)
              }}
            />
            <Button
              size="sm"
              disabled={
                !ready ||
                !agents.some((task) => task.id === agent) ||
                channel === '' ||
                grants.includes(pair) ||
                next.length > 2000
              }
              onClick={() => {
                update({ grants: next }, true)
              }}
            >
              Grant access
            </Button>
          </div>
          {input !== '' && channel === '' && (
            <p className="text-sm text-muted-foreground">
              Paste a Slack message link or a channel ID such as C1234567890.
            </p>
          )}
          {channel !== '' && (
            <p className="text-sm text-muted-foreground">
              {grants.includes(pair) ? 'Already granted' : 'Conversation'} - {channel}
            </p>
          )}
        </SettingRow>
        <SettingRow
          label="Channel history"
          description="Let each granted agent browse messages in its conversations, 15 at a time. Existing follows and reply delivery stay unchanged."
        >
          <SettingSwitch
            label="Slack channel history"
            checked={history}
            hint={history ? 'Block history' : 'Allow history'}
            onCheckedChange={(on) => {
              update({ history: on })
            }}
          />
        </SettingRow>
        <SettingRow
          label="File downloads"
          description="Allow all agents listed here to save files up to 25 MB from their granted conversations into Downloads/Slack. Previously saved files stay in place when turned off."
        >
          <SettingSwitch
            label="Slack file downloads"
            checked={files}
            hint={files ? 'Block file downloads' : 'Allow file downloads'}
            onCheckedChange={(on) => {
              update({ files: on })
            }}
          />
        </SettingRow>
      </SettingsCard>
    </fieldset>
  )
}

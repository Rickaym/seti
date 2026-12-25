import {
  accessBase,
  type AccessItem,
  type IntegrationStatus,
  type Task,
  type TaskAccessInput,
  type TaskAccessView,
} from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { OptionSelect } from '@/components/OptionSelect'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useTasks } from '@/hooks/useTasks'
import { toast } from '@/lib/toast'
import { McpSessionNote } from '@/panels/access/McpSessionNote'
import { appliesFor, noteAccessChange, useTaskAccess } from '@/panels/access/access'

interface Props {
  names: string[]
  provider: IntegrationStatus['provider']
}

const labels = { gmail: 'Gmail', slack: 'Slack', whatsapp: 'WhatsApp' }
const state = (on: boolean) => (on ? 'On' : 'Off')

function origin(item: AccessItem, profile: string) {
  const source = item.credential === null ? 'default' : profile
  return item.override === null ? `${state(item.enabled)} from ${source}` : `${state(item.enabled)} for this agent`
}

function Grants({ task, names, provider }: Props & { task: Task }) {
  const { view, setView, load } = useTaskAccess(task.id, task.profile_id)
  const caps = useCapabilities(task)
  const [busy, setBusy] = useState(false)
  if (caps?.mcp_servers === false) {
    return <p>{caps.label} agents cannot load MCP servers.</p>
  }
  if (view?.task_id !== task.id) {
    return (
      <div className="flex items-center justify-between">
        <span role="status">Loading access...</span>
        <Button variant="ghost" size="sm" onClick={load}>
          Retry
        </Button>
      </div>
    )
  }
  const save = async (item: AccessItem, enabled: boolean | null) => {
    setBusy(true)
    try {
      const body: TaskAccessInput = { kind: 'mcp', id: item.id, enabled }
      setView(await apiPut<TaskAccessView>(`/tasks/${task.id}/access`, body))
      noteAccessChange(task.id)
      toast.success(appliesFor(['mcp']))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {Array.from(new Set(names)).map((name) => {
        const item = view.items.find((row) => row.kind === 'mcp' && row.id === name)
        if (!item) {
          return (
            <p className="wrap-anywhere" key={name}>
              {name} is unavailable to this agent.
            </p>
          )
        }
        const reset = item.credential === null ? 'Use default' : 'Use credential'
        return (
          <div key={name} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
            <div className="min-w-0 flex-1 basis-36 wrap-anywhere">
              <span className="font-medium text-foreground">{name}</span>
              <span className="ml-2">{origin(item, view.profile.name)}</span>
              {item.unusable !== null ? <p>{item.unusable}</p> : <McpSessionNote item={item} />}
            </div>
            {item.override !== null && (
              <Button
                size="xs"
                variant="outline"
                aria-label={`${reset} for ${name}`}
                disabled={busy}
                onClick={() => void save(item, null)}
              >
                {reset} ({state(accessBase(item))})
              </Button>
            )}
            <Switch
              aria-label={`${name} access`}
              checked={item.enabled}
              disabled={busy || item.unusable !== null}
              onCheckedChange={(on) => void save(item, on)}
            />
          </div>
        )
      })}
      {provider === 'gmail' && (
        <p>
          Gmail attachments require access from the agent or its credential. The global default alone does not grant
          downloads.
        </p>
      )}
      {provider === 'slack' && <p>Slack thread grants for the native mod are separate from server access.</p>}
    </>
  )
}

export function IntegrationAccess({ names, provider }: Props) {
  const { tasks, loaded, error, refresh } = useTasks()
  const [selected, setSelected] = useState('')
  const task = tasks.find((t) => t.id === selected)
  if (error !== null) {
    return (
      <div role="alert">
        {error}{' '}
        <Button size="sm" variant="ghost" onClick={refresh}>
          Retry
        </Button>
      </div>
    )
  }
  if (!loaded) {
    return <p role="status">Loading agents...</p>
  }
  if (tasks.length === 0) {
    return <p>No active agents.</p>
  }
  if (names.length === 0) {
    return <p>No configured server.</p>
  }
  const titles = new Set<string>()
  const duplicates = new Set<string>()
  for (const agent of tasks) {
    if (titles.has(agent.title)) {
      duplicates.add(agent.title)
    }
    titles.add(agent.title)
  }
  const choices = tasks
    .map(({ id, title }) => ({ value: id, label: duplicates.has(title) ? `${title} (${id.slice(0, 8)})` : title }))
    .sort((a, b) => a.label.localeCompare(b.label))
  return (
    <div className="space-y-2 text-xs text-muted-foreground">
      <OptionSelect
        label={`${labels[provider]} agent`}
        placeholder="Choose agent"
        value={task?.id ?? ''}
        choices={choices}
        onChange={setSelected}
        size="sm"
        className="text-foreground"
      />
      {task && <Grants key={task.id} task={task} names={names} provider={provider} />}
    </div>
  )
}

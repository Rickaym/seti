import {
  awsOutcomeLine,
  SETI_CONTROL_HINTS,
  SETI_CONTROL_LABELS,
  startsNoAgentsNote,
  type AccessItem,
  type AccessKind,
  type AwsOutcome,
  type Task,
  type TaskAccessInput,
  type TaskAccessView,
} from '@seti/shared'
import { Container, Pencil, Search, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Hint } from '@/components/Hint'
import { InfoTip } from '@/components/InfoTip'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useScrollEdges } from '@/hooks/useScrollEdges'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { McpAuthDialog } from '@/panels/capabilities/McpAuthDialog'
import { TaskCredentials } from '@/panels/tasks/TaskProfile'
import { AccessFooter } from './AccessFooter'
import { AccessList, KIND_ICONS } from './AccessList'
import { DockerRow } from './DockerSwitch'
import { ProxyRow } from './ProxySwitch'
import { ReachGroups, type SettingsTab } from './ReachGroups'
import { SETI_CONTROL_ICONS, SetiControlRow } from './SetiControl'
import { TaskHostsRow } from './TaskHosts'
import { WorkersRow } from './WorkersSwitch'
import { mcpBroken, noteAccessChange, useTaskAccess, useTaskReach } from './access'
import { unavailableKinds } from './unavailable'

const APPLIES = 'Applies from the next turn'
/** MCP servers and plugins reach a running agent between its turns, so they say so. */
const appliesFor = (kinds: readonly AccessItem['kind'][]) =>
  kinds.every((kind) => kind === 'mcp' || kind === 'plugin') ? 'Loads once the agent is idle' : APPLIES

/** Off is least privilege, so it reads muted; broken means on but not working, as without a key. */
type ChipState = 'on' | 'off' | 'broken'

interface Chip {
  key: string
  icon: LucideIcon
  label: string
  state: ChipState
  hint: string
}

const CHIP_TONE: Record<ChipState, string> = {
  on: 'border-border text-foreground',
  off: 'border-border/60 text-muted-foreground',
  broken: 'border-warning/60 bg-warning/10 text-foreground',
}

function chipState(enabled: number, broken: number): ChipState {
  if (enabled === 0) {
    return 'off'
  }
  return broken > 0 ? 'broken' : 'on'
}

function sshChip(items: readonly AccessItem[]): Chip {
  const enabled = items.filter((item) => item.kind === 'ssh' && item.enabled)
  const names = enabled.map((item) => item.name)
  const blocked = enabled.filter((item) => item.missing_key.length > 0).map((item) => item.name)
  const hint = names.length === 0 ? 'No SSH hosts' : `SSH to ${names.join(', ')}`
  return {
    key: 'ssh',
    icon: KIND_ICONS.ssh,
    label: names.length === 0 ? 'SSH' : `SSH ${names.join(', ')}`,
    state: chipState(names.length, blocked.length),
    hint: blocked.length === 0 ? hint : `${hint}; no key for ${blocked.join(', ')}`,
  }
}

function mcpChip(items: readonly AccessItem[]): Chip {
  const enabled = items.filter((item) => item.kind === 'mcp' && item.enabled && item.unusable === null)
  const broken = enabled.filter(mcpBroken).map((item) => item.name)
  const hint = `${String(enabled.length)} MCP servers on`
  return {
    key: 'mcp',
    icon: KIND_ICONS.mcp,
    label: enabled.length === 0 ? 'MCP' : `${String(enabled.length)} MCP`,
    state: chipState(enabled.length, broken.length),
    hint: broken.length === 0 ? hint : `${hint}; not working in the latest session: ${broken.join(', ')}`,
  }
}

function setiChip({ seti_control: level, workers }: TaskAccessView, delegatedBy: string | null): Chip {
  const hint = `Seti control ${SETI_CONTROL_LABELS[level]}: ${SETI_CONTROL_HINTS[level].toLowerCase()}`
  const startsNone = startsNoAgentsNote({ seti_control: level, workers, delegated_by: delegatedBy })
  return {
    key: 'seti',
    icon: SETI_CONTROL_ICONS[level],
    label: level === 'off' ? 'Seti' : `Seti ${SETI_CONTROL_LABELS[level]}`,
    state: level === 'off' ? 'off' : 'on',
    hint: startsNone === null ? hint : `${hint}. ${startsNone}`,
  }
}

/** Unsandboxed, AWS is the host's own; on without a role in the set, it does not work. */
function awsChipState(aws: AwsOutcome, enabled: number): ChipState {
  if (aws.state === 'host') {
    return 'on'
  }
  return chipState(enabled, aws.state === 'no_role' ? 1 : 0)
}

const DOCKER_CHIP: Chip = {
  key: 'docker',
  icon: Container,
  label: 'Docker',
  state: 'on',
  hint: "Docker through Seti's guarded socket: its own containers, folders read-only",
}

/** The chips of what is on, without those the agent's runtime cannot use. */
function chips({ items, aws, docker }: TaskAccessView, unavailable: Partial<Record<AccessKind, unknown>>): Chip[] {
  const on = (kind: AccessItem['kind']) => items.filter((item) => item.kind === kind && item.enabled)
  const count = (kind: AccessItem['kind'], label: string, noun: string): Chip => {
    const n = on(kind).length
    const shown = n === 1 ? label.replace(/s$/u, '') : label
    return {
      key: kind,
      icon: KIND_ICONS[kind],
      label: n === 0 ? label : `${String(n)} ${shown}`,
      state: chipState(n, 0),
      hint: `${String(n)} ${noun} on`,
    }
  }
  return [
    sshChip(items),
    {
      key: 'aws',
      icon: KIND_ICONS.aws,
      label: 'AWS',
      state: awsChipState(aws, on('aws').length),
      hint: awsOutcomeLine(aws),
    },
    ...(unavailable.mcp === undefined ? [mcpChip(items)] : []),
    count('pack', 'packs', 'context packs'),
    ...(unavailable.plugin === undefined ? [count('plugin', 'plugins', 'plugins')] : []),
    ...(docker.on && docker.unavailable === null ? [DOCKER_CHIP] : []),
  ]
}

function CredentialsRow({ task, onChanged }: { task: Task; onChanged: () => void }) {
  return (
    <section aria-label="Credentials" className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-2xs font-medium text-muted-foreground">Credentials</span>
      <TaskCredentials task={task} onChanged={onChanged} />
    </section>
  )
}

/** Calm draws the access dialog rounded on a desktop and as a full screen on a phone. */
const CALM_DIALOG =
  'calm:rounded-[16px] calm:p-4.5 calm:ring-input calm:max-md:inset-0 calm:max-md:h-[var(--app-height,100dvh)] calm:max-md:max-h-none calm:max-md:max-w-none calm:max-md:translate-x-0 calm:max-md:translate-y-0 calm:max-md:rounded-none calm:max-md:pt-[calc(env(safe-area-inset-top)+1rem)] calm:max-md:pb-[calc(env(safe-area-inset-bottom)+1rem)] calm:max-md:ring-0'

/** The agent's access at a glance in its details: what is on, muted what is off. */
export function AccessSummary({
  task,
  onOpen,
}: {
  task: Pick<Task, 'id' | 'runtime' | 'delegated_by'>
  onOpen: () => void
}) {
  const { view } = useTaskAccess(task.id)
  const unavailable = unavailableKinds(useCapabilities(task))
  return (
    <div className="flex min-w-0 items-start gap-1">
      {view === null ? (
        <span className="text-muted-foreground">Loading...</span>
      ) : (
        <ul aria-label="Access" className="flex min-w-0 flex-1 flex-wrap gap-1">
          {[...chips(view, unavailable), setiChip(view, task.delegated_by)].map((chip) => {
            const Icon = chip.icon
            return (
              <li key={chip.key} className="min-w-0">
                <Hint text={chip.hint}>
                  <span
                    data-on={chip.state === 'on'}
                    data-state={chip.state}
                    className={cn(
                      'flex max-w-56 items-center gap-1 border px-1.5 py-px text-2xs',
                      'calm:gap-1.5 calm:rounded-full calm:px-2.5 calm:py-0.5 calm:text-meta',
                      CHIP_TONE[chip.state],
                    )}
                  >
                    <Icon className="size-3 shrink-0" aria-hidden />
                    <span className="truncate">{chip.label}</span>
                  </span>
                </Hint>
              </li>
            )
          })}
        </ul>
      )}
      <Hint text="Edit access">
        <Button size="sm" variant="outline" aria-label="Edit access" className="shrink-0" onClick={onOpen}>
          <Pencil />
          Edit
        </Button>
      </Hint>
    </div>
  )
}

/**
 * Everything the agent may reach: each item follows the default for every agent or this agent's
 * own choice. A change restarts the session at the next turn.
 */
export function TaskAccessDialog({
  task,
  onChanged,
  onClose,
  onSettings,
}: {
  task: Task
  onChanged: () => void
  onClose: () => void
  /** Closes the dialog on a tab of the agent's settings, for a lever kept there. */
  onSettings: (tab: SettingsTab) => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [signIn, setSignIn] = useState<string | null>(null)
  const { view, setView, load } = useTaskAccess(task.id, task.profile_id)
  const caps = useCapabilities(task)
  const unavailable = unavailableKinds(caps)

  const [bulk, setBulk] = useState(false)
  const { ref: scroller, edges } = useScrollEdges('y')
  const reach = useTaskReach(task.id, view)

  const setAll = async (items: readonly AccessItem[], enabled: boolean) => {
    setBulk(true)
    try {
      for (const item of items.filter((candidate) => candidate.enabled !== enabled)) {
        const body: TaskAccessInput = { kind: item.kind, id: item.id, enabled }
        setView(await apiPut<TaskAccessView>(`/tasks/${task.id}/access`, body))
      }
      noteAccessChange(task.id)
      toast.success(appliesFor(items.map((item) => item.kind)))
    } catch (e) {
      toast.error(errorText(e))
      load()
    } finally {
      setBulk(false)
    }
  }

  const change = async (item: AccessItem, enabled: boolean | null) => {
    setBusy(`${item.kind}:${item.id}`)
    try {
      const body: TaskAccessInput = { kind: item.kind, id: item.id, enabled }
      setView(await apiPut<TaskAccessView>(`/tasks/${task.id}/access`, body))
      noteAccessChange(task.id)
      toast.success(appliesFor([item.kind]))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          onClose()
        }
      }}
    >
      <DialogContent
        className={cn(
          'flex max-h-[85dvh] flex-col gap-3 overflow-hidden sm:max-w-lg md:max-w-3xl max-md:max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] max-md:overflow-hidden',
          CALM_DIALOG,
        )}
        sheet={false}
        aria-describedby={undefined}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle className="truncate">Access of {task.title}</DialogTitle>
        </DialogHeader>
        <div
          ref={scroller}
          data-fade-top={edges.start ? '' : undefined}
          data-fade-bottom={edges.end ? '' : undefined}
          className="-mx-4 -mt-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-1"
        >
          <p className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
            Applies next turn.
            <InfoTip
              label="About access"
              text="Each item follows its default unless this agent has its own choice. Changes apply from the next turn; MCP servers and plugins load as soon as the agent is idle, keeping the conversation."
            />
          </p>
          {reach !== null && view !== null && (
            <ReachGroups
              reach={reach}
              act={{
                taskId: task.id,
                items: view.items,
                turnOn: (item) => void change(item, true),
                close: onClose,
                settings: onSettings,
                signIn: setSignIn,
              }}
            />
          )}
          <CredentialsRow task={task} onChanged={onChanged} />
          {view !== null && (
            <SetiControlRow
              task={task}
              level={view.seti_control}
              workers={view.workers}
              onSaved={(level) => {
                setView({ ...view, seti_control: level })
                onChanged()
              }}
            />
          )}
          {view !== null && (
            <WorkersRow
              task={task}
              level={view.seti_control}
              on={view.workers}
              onSaved={(workers) => {
                setView({ ...view, workers })
                onChanged()
              }}
            />
          )}
          {view !== null && (
            <div className="grid gap-3 md:grid-cols-2">
              <ProxyRow task={task} sandboxed={view.sandboxed} onSaved={onChanged} />
              <DockerRow
                task={task}
                docker={view.docker}
                onSaved={(on) => {
                  setView({ ...view, docker: { ...view.docker, on } })
                  onChanged()
                }}
              />
            </div>
          )}
          {view !== null && view.hosts.length > 0 && (
            <TaskHostsRow
              taskId={task.id}
              hosts={view.hosts}
              onChanged={(hosts) => {
                setView({ ...view, hosts })
              }}
            />
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search access"
              placeholder="Search hosts, servers, packs, plugins"
              className="pl-7"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
              }}
            />
          </div>
          {view === null ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : (
            <ErrorBoundary name="Access" kind="inline">
              <AccessList
                items={view.items}
                query={query}
                busy={busy}
                frozen={bulk}
                profile={view.profile}
                columns={2}
                onChange={(item, enabled) => void change(item, enabled)}
                onSetAll={(items, enabled) => void setAll(items, enabled)}
                onSignIn={(item) => {
                  setSignIn(item.name)
                }}
                unavailable={unavailable}
                runtime={caps?.label ?? null}
              />
            </ErrorBoundary>
          )}
        </div>
        {view !== null && (
          <AccessFooter
            task={task}
            view={view}
            onSaved={(next) => {
              setView(next)
              noteAccessChange(task.id)
            }}
          />
        )}
      </DialogContent>
      {signIn !== null && (
        <McpAuthDialog
          serverName={signIn}
          repoId={undefined}
          taskId={task.id}
          onClose={() => {
            setSignIn(null)
          }}
          onDone={() => {
            toast.success(`Signed in to ${signIn}; the next turn connects with it`)
            load()
          }}
        />
      )}
    </Dialog>
  )
}

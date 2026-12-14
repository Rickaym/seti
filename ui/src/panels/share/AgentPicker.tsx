import { listedStatus, type TaskListEntry } from '@seti/shared'
import { Check, Plus, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { CardNote } from '@/components/CardNote'
import { ChangingText } from '@/components/ChangingText'
import { Hint } from '@/components/Hint'
import { Input } from '@/components/ui/input'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { cn } from '@/lib/utils'
import { ModAgentAccent } from '@/panels/tasks/ModAgentAccent'
import { StatusLight } from '@/panels/tasks/StatusPill'
import { UnseenDot } from '@/panels/tasks/UnseenDot'
import { filterAgents, groupAgents, repoLabel, type AgentRow } from '@/panels/tasks/agent-list'
import { reasonLine } from '@/panels/tasks/status-label'

const ROW = cn(
  'focus-ring-inset flex w-full items-center border-b border-border py-2 text-left',
  'min-h-13 gap-2.5 px-4 last:border-b-0 hover:bg-accent/60',
)

const GROUP_HEADER = cn(
  'sticky top-0 z-10 border-b border-border font-semibold text-muted-foreground',
  'bg-popover px-4 pt-2.5 pb-1.5 text-meta',
)

const newestFirst = (a: AgentRow, b: AgentRow) => b.task.updated_at.localeCompare(a.task.updated_at)

interface RowProps {
  row: AgentRow
  picked: boolean
  place: 'list' | 'needsYou'
  onPick: (taskId: string) => void
}

/** One agent as the sidebar shows it: its planet or mod accent, title and reason line. */
function AgentOption({ row, picked, place, onPick }: RowProps) {
  const { task, running, status } = row
  const reason = reasonLine(task, status)
  return (
    <Hint slow text={repoLabel(task)}>
      <button
        type="button"
        role="radio"
        aria-checked={picked}
        {...agentColorAttr(task.color)}
        onClick={() => {
          onPick(task.id)
        }}
        className={cn(ROW, picked && (task.color === null ? 'bg-accent' : 'agent-tint'))}
      >
        <ModAgentAccent status={status} subagents={running} agent={task} place={place} className="-my-2 -ml-1.5" />
        <StatusLight status={status} place={place} subagents={running} agent={task} />
        <span className={cn('min-w-0 truncate text-sm font-medium', reason === null && 'flex-1')}>{task.title}</span>
        <ChangingText
          text={reason}
          track={`picker:${task.id}`}
          testId="status-line"
          className="min-w-[10ch] flex-1 text-xs text-muted-foreground"
        />
        {task.unseen && <UnseenDot />}
        {picked && <Check className="size-4 shrink-0 text-foreground" aria-hidden />}
      </button>
    </Hint>
  )
}

interface PickerProps {
  tasks: readonly TaskListEntry[]
  picked: string | null
  onPick: (taskId: string) => void
  onNewAgent: () => void
  /** Why New agent waits, such as files still uploading; null when it can go. */
  newAgentBlocked: string | null
}

/** Where the share goes: an agent, those that need the user and the latest first, or a new one. */
export function AgentPicker({ tasks, picked, onPick, onNewAgent, newAgentBlocked }: PickerProps) {
  const [query, setQuery] = useState('')
  const rows = useMemo(
    () =>
      tasks.map((task): AgentRow => {
        const running = task.subtask_counts.running
        return { task, running, status: listedStatus(task, running) }
      }),
    [tasks],
  )
  const { needsYou, others } = useMemo(() => groupAgents(filterAgents(rows, query)), [rows, query])
  const option = (place: 'list' | 'needsYou') => (row: AgentRow) => (
    <AgentOption key={row.task.id} row={row} picked={row.task.id === picked} place={place} onPick={onPick} />
  )
  return (
    <section
      aria-label="Send to"
      className="flex min-h-60 flex-col border border-border overflow-hidden rounded-[16px] bg-popover"
    >
      <div className="relative border-b border-border px-3 py-2.5">
        <Search className="pointer-events-none absolute top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground left-5.5" />
        <Input
          type="search"
          aria-label="Search agents"
          placeholder="Search agents"
          className="h-8 rounded-lg pl-8"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
          }}
        />
      </div>
      <Hint text={newAgentBlocked ?? 'Start a new agent with this share'}>
        <span className="block">
          <button
            type="button"
            disabled={newAgentBlocked !== null}
            onClick={onNewAgent}
            className={cn(ROW, 'text-sm font-medium disabled:opacity-50 text-foreground')}
          >
            <Plus className="size-4 shrink-0" aria-hidden />
            New agent
          </button>
        </span>
      </Hint>
      <div role="radiogroup" aria-label="Agents" className="min-h-0 flex-1 overflow-y-auto">
        {tasks.length > 0 && needsYou.length + others.length === 0 && (
          <CardNote>No agents match &quot;{query.trim()}&quot;.</CardNote>
        )}
        {needsYou.length > 0 && (
          <div role="group" aria-label="Needs you">
            <p className={cn(GROUP_HEADER, 'text-attention')}>Needs you</p>
            {needsYou.map(option('needsYou'))}
          </div>
        )}
        {others.length > 0 && (
          <div role="group" aria-label="Recent">
            {needsYou.length > 0 && <p className={GROUP_HEADER}>Recent</p>}
            {others.toSorted(newestFirst).map(option('list'))}
          </div>
        )}
      </div>
    </section>
  )
}

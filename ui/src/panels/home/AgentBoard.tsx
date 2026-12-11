import { listedStatus, type ArchivedTaskEntry, type HomeAgentStats, type TaskListEntry } from '@seti/shared'
import { GitMerge, Trophy } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { useCalmLayout } from '@/components/theme/layout'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { cn } from '@/lib/utils'
import { ArchivedLight, StatusLight } from '@/panels/tasks/StatusPill'
import { AgentTick } from '@/panels/tasks/calm/AgentTick'

const SHOWN = 12

interface Row {
  task: TaskListEntry | ArchivedTaskEntry
  stats: HomeAgentStats
}

const turns = (count: number) => `${String(count)} ${count === 1 ? 'turn' : 'turns'}`

interface BoardRowProps {
  task: TaskListEntry | ArchivedTaskEntry
  stats: HomeAgentStats
  rank: number
  onOpen: () => void
  onHighlight: (on: boolean) => void
}

/** Marks the row's node on the graph while the pointer or focus is on the row. */
const highlighting = (onHighlight: (on: boolean) => void) => ({
  onPointerEnter: () => {
    onHighlight(true)
  },
  onPointerLeave: () => {
    onHighlight(false)
  },
  onFocus: () => {
    onHighlight(true)
  },
  onBlur: () => {
    onHighlight(false)
  },
})

/** The agent's light, as the sidebar draws it, or the archived mark. */
function Light({ task }: { task: TaskListEntry | ArchivedTaskEntry }) {
  return 'archive' in task ? <ArchivedLight /> : <StatusLight status={listedStatus(task)} place="home" />
}

/** Calm's row: the agent's tick and light, its title over what it shipped, as the sidebar reads. */
function CalmBoardRow({ task, stats, onOpen, onHighlight }: BoardRowProps) {
  return (
    <button
      type="button"
      onClick={onOpen}
      {...highlighting(onHighlight)}
      className="focus-ring relative flex w-full items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-accent max-md:min-h-11"
    >
      <AgentTick color={task.color} className="top-2.5" />
      <span className="flex h-5 shrink-0 items-center">
        <Light task={task} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui">{task.title}</span>
        <span className="block text-meta text-muted-foreground tabular-nums">
          {stats.merged_30d} merged, {turns(stats.turns_30d)}
        </span>
      </span>
    </button>
  )
}

function ClassicBoardRow({ task, stats, rank, onOpen, onHighlight }: BoardRowProps) {
  return (
    <button
      type="button"
      {...agentColorAttr(task.color)}
      onClick={onOpen}
      {...highlighting(onHighlight)}
      className="focus-ring flex w-full items-center gap-2 py-1.5 text-left text-xs hover:bg-accent max-md:min-h-11"
    >
      <span className="w-4 shrink-0 text-right text-muted-foreground tabular-nums">{rank}</span>
      <span
        aria-hidden
        className={cn('size-2.5 shrink-0', task.color === null ? 'bg-muted-foreground' : 'bg-(--agent-stripe)')}
      />
      <span className="min-w-0 flex-1 truncate">{task.title}</span>
      <Light task={task} />
      <Hint text="PRs merged in 30 days">
        <span className="flex w-10 shrink-0 items-center justify-end gap-1 tabular-nums">
          <GitMerge className="size-3 text-muted-foreground" aria-label="merged" />
          {stats.merged_30d}
        </span>
      </Hint>
      <Hint text="Turns in 30 days">
        <span className="shrink-0 text-right whitespace-nowrap text-muted-foreground tabular-nums">
          {turns(stats.turns_30d)}
        </span>
      </Hint>
    </button>
  )
}

function BoardRow(props: BoardRowProps) {
  const [calm] = useCalmLayout()
  return calm ? <CalmBoardRow {...props} /> : <ClassicBoardRow {...props} />
}

/** Agents by PRs merged over 30 days, then by turns; each row opens its agent. */
export function AgentBoard({
  stats,
  tasks,
  onOpen,
  onHighlight,
}: {
  stats: readonly HomeAgentStats[]
  tasks: ReadonlyMap<string, TaskListEntry | ArchivedTaskEntry>
  onOpen: (taskId: string) => void
  onHighlight: (taskId: string | null) => void
}) {
  const rows = stats.flatMap((entry): Row[] => {
    const task = tasks.get(entry.task_id)
    return task === undefined ? [] : [{ task, stats: entry }]
  })
  return (
    <section aria-labelledby="home-agents" className="flex flex-col gap-2">
      <h2 id="home-agents" className="flex items-center gap-1.5 text-sm font-semibold">
        <Trophy className="size-4 calm:hidden" aria-hidden />
        Agents
      </h2>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">No agent ran a turn or merged a PR in the last 30 days.</p>
      ) : (
        <ol className="flex flex-col">
          {rows.slice(0, SHOWN).map(({ task, stats: entry }, index) => (
            <li key={task.id}>
              <BoardRow
                task={task}
                stats={entry}
                rank={index + 1}
                onOpen={() => {
                  onOpen(task.id)
                }}
                onHighlight={(on) => {
                  onHighlight(on ? `agent:${task.id}` : null)
                }}
              />
            </li>
          ))}
        </ol>
      )}
      {rows.length > SHOWN && <p className="text-xs text-muted-foreground">and {rows.length - SHOWN} more</p>}
    </section>
  )
}

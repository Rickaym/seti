import { listedStatus, waitsOnYou, type TaskListEntry } from '@seti/shared'
import { ChangingText } from '@/components/ChangingText'
import { StatusGlyph } from '@/components/StatusGlyph'
import { useNeedsYou } from '@/hooks/useNeedsYou'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { cn } from '@/lib/utils'
import { useOpenFromNeedsYou } from '@/panels/requests/useRequestsPane'
import { StatusLight } from '@/panels/tasks/StatusPill'
import { reasonLine } from '@/panels/tasks/status-label'

const SHOWN = 3

/** The agents that cannot go on without the user, first on the page; nothing when none wait. */
export function NeedsYouStrip({ tasks }: { tasks: readonly TaskListEntry[] }) {
  const { open } = useNeedsYou()
  const openAgent = useOpenFromNeedsYou()
  const waiting = tasks
    .map((task) => ({ task, status: listedStatus(task) }))
    .filter(({ task, status }) => waitsOnYou(task, status))
    .sort((a, b) => Date.parse(a.task.updated_at) - Date.parse(b.task.updated_at))
  if (waiting.length === 0) {
    return null
  }
  return (
    <section
      aria-label="Needs you"
      className="flex shrink-0 items-center overflow-x-auto border-b border-border max-md:flex-col max-md:items-stretch gap-2 bg-background px-5 py-2.5 text-ui max-md:px-3"
    >
      <button
        type="button"
        onClick={open}
        className="focus-ring flex shrink-0 items-center gap-1.5 font-semibold hover:underline mr-1 text-foreground pointer-coarse:min-h-11"
      >
        <StatusGlyph state="blocked" size="count" label={null} />
        {waiting.length} need you
      </button>
      {waiting.slice(0, SHOWN).map(({ task, status }) => (
        <button
          key={task.id}
          type="button"
          {...agentColorAttr(task.color)}
          onClick={() => {
            openAgent(task.id)
          }}
          className={cn(
            'focus-ring flex min-w-0 items-center gap-2 border border-border py-1 pr-2 pl-3 text-left hover:bg-accent md:max-w-80',
            'rounded-lg py-1.5 pr-3 pl-2.5 md:max-w-96 max-md:min-h-11',
          )}
        >
          <StatusLight status={status} place="home" agent={task} />
          <span className="min-w-0 truncate font-semibold">{task.title}</span>
          <ChangingText
            text={reasonLine(task, status)}
            track={`strip:${task.id}`}
            className="min-w-0 text-muted-foreground"
          />
        </button>
      ))}
      {waiting.length > SHOWN && (
        <button
          type="button"
          onClick={open}
          className="focus-ring shrink-0 text-left text-muted-foreground hover:underline pointer-coarse:min-h-11"
        >
          and {waiting.length - SHOWN} more
        </button>
      )}
    </section>
  )
}

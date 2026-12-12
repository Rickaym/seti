import { listedStatus, waitsOnYou, type TaskListEntry } from '@seti/shared'
import { CircleAlert } from 'lucide-react'
import { StatusGlyph } from '@/components/StatusGlyph'
import { useCalmLayout } from '@/components/theme/layout'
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
  const [calm] = useCalmLayout()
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
      className="flex shrink-0 items-center gap-3 overflow-x-auto border-b border-border bg-card px-4 py-2 text-xs max-md:flex-col max-md:items-stretch max-md:gap-1 max-md:px-3 calm:gap-2 calm:bg-background calm:px-5 calm:py-2.5 calm:text-ui calm:max-md:px-3"
    >
      <button
        type="button"
        onClick={open}
        className="focus-ring flex shrink-0 items-center gap-1.5 font-semibold text-destructive hover:underline calm:mr-1 calm:text-foreground pointer-coarse:min-h-11"
      >
        {calm ? (
          <StatusGlyph state="blocked" size="count" label={null} />
        ) : (
          <CircleAlert className="size-3.5" aria-hidden />
        )}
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
            calm
              ? 'rounded-[10px] py-1.5 pr-3 pl-2.5 md:max-w-96 max-md:min-h-11'
              : 'agent-stripe pointer-coarse:min-h-11',
          )}
        >
          <StatusLight status={status} place="home" />
          <span className="shrink-0 font-medium calm:font-semibold">{task.title}</span>
          <span className="truncate text-muted-foreground">{reasonLine(task, status)}</span>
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

import { listedStatus, waitsOnYou, type TaskListEntry } from '@seti/shared'
import { useState } from 'react'
import { ChangingText } from '@/components/ChangingText'
import { StatusGlyph } from '@/components/StatusGlyph'
import { LeavingList } from '@/components/motion/Leaving'
import { Reveal } from '@/components/motion/Reveal'
import { keysOf } from '@/components/motion/presence'
import { useValuePop } from '@/components/motion/use-value-pop'
import { useNeedsYou } from '@/hooks/useNeedsYou'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { cn } from '@/lib/utils'
import { useOpenFromNeedsYou } from '@/panels/requests/useRequestsPane'
import { StatusLight } from '@/panels/tasks/StatusPill'
import { reasonLine } from '@/panels/tasks/status-label'

const SHOWN = 3

interface Waiting {
  task: TaskListEntry
  status: ReturnType<typeof listedStatus>
}

const keyOf = ({ task }: Waiting) => task.id

const waitingOf = (tasks: readonly TaskListEntry[]): Waiting[] =>
  tasks
    .map((task) => ({ task, status: listedStatus(task) }))
    .filter(({ task, status }) => waitsOnYou(task, status))
    .sort((a, b) => Date.parse(a.task.updated_at) - Date.parse(b.task.updated_at))

/** One waiting agent: its light, name and reason; a press opens it. */
function WaitingAgent({ task, status }: Waiting) {
  const openAgent = useOpenFromNeedsYou()
  return (
    <button
      type="button"
      {...agentColorAttr(task.color)}
      onClick={() => {
        openAgent(task.id)
      }}
      className={cn(
        'focus-ring flex w-full min-w-0 items-center gap-2 border border-border py-1 pr-2 pl-3 text-left hover:bg-accent md:max-w-80',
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
  )
}

function Strip({ waiting }: { waiting: readonly Waiting[] }) {
  const { open } = useNeedsYou()
  const countRef = useValuePop<HTMLSpanElement>(waiting.length)
  return (
    <section
      aria-label="Needs you"
      className="flex items-center overflow-x-auto border-b border-border max-md:flex-col max-md:items-stretch gap-2 bg-background px-5 py-2.5 text-ui max-md:px-3"
    >
      <button
        type="button"
        onClick={open}
        className="focus-ring flex shrink-0 items-center gap-1.5 font-semibold hover:underline mr-1 text-foreground pointer-coarse:min-h-11"
      >
        <StatusGlyph state="blocked" size="count" label={null} />
        <span ref={countRef} className="inline-block tabular-nums">
          {waiting.length}
        </span>{' '}
        need you
      </button>
      <LeavingList items={waiting.slice(0, SHOWN)} keyOf={keyOf} grow className="min-w-0 shrink-0 md:shrink">
        {(entry) => <WaitingAgent {...entry} />}
      </LeavingList>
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

/**
 * The agents that cannot go on without the user, first on the page; nothing when none wait. An
 * agent that stops waiting folds out of the strip, and the strip folds away with the last one.
 */
export function NeedsYouStrip({ tasks }: { tasks: readonly TaskListEntry[] }) {
  const waiting = waitingOf(tasks)
  const [held, setHeld] = useState(waiting)
  if (waiting.length > 0 && keysOf(waiting, keyOf) !== keysOf(held, keyOf)) {
    setHeld(waiting)
  }
  return (
    <Reveal open={waiting.length > 0} className="shrink-0">
      <Strip waiting={waiting.length > 0 ? waiting : held} />
    </Reveal>
  )
}

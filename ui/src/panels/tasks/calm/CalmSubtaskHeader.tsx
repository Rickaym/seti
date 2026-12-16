import { listedStatus, type SubtaskBrief, type SubtaskStatus, type TaskListEntry } from '@seti/shared'
import { ChevronLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { Planet } from '@/components/Planet'
import { StatusGlyph } from '@/components/StatusGlyph'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import { Button } from '@/components/ui/button'
import { useNow } from '@/hooks/useNow'
import { navigate } from '@/lib/route'
import { SUBTASK_LABEL, subtaskElapsed, subtaskRouteId } from '@/lib/subtasks'
import { CalmHeaderRow, Crumb } from './CalmAgentHeader'
import { CalmPhoneRow } from './CalmPhoneHeader'
import { SUBTASK_GLYPH } from './subtask-glyph'

const word = (status: SubtaskStatus) => {
  const label = SUBTASK_LABEL[status]
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** The subagent's state mark: its shape and the state in a word. */
function SubtaskStateMark({ status }: { status: SubtaskStatus }) {
  return (
    <span
      data-status-mark={status}
      className="inline-flex shrink-0 items-center gap-1.5 text-meta whitespace-nowrap text-muted-foreground"
    >
      <StatusGlyph state={SUBTASK_GLYPH[status]} size="header" label={null} />
      <span className="dense:sr-only">{word(status)}</span>
    </span>
  )
}

interface Parent {
  label: string
  open: () => void
}

/** Where Back leads: the parent subagent of a nested one, else the agent. */
function parentOf(task: TaskListEntry, parent: SubtaskBrief | undefined): Parent {
  if (parent === undefined) {
    return {
      label: task.title,
      open: () => {
        navigate('agents', task.id)
      },
    }
  }
  return {
    label: plainLine(parent.description),
    open: () => {
      navigate('agents', subtaskRouteId(task.id, parent.tool_use_id))
    },
  }
}

function CrumbLink({ label, planet, onOpen }: { label: string; planet?: ReactNode; onOpen: () => void }) {
  return (
    <Crumb>
      <button
        type="button"
        className="focus-ring inline-flex max-w-full items-center gap-1.5 rounded-sm hover:text-foreground"
        onClick={onOpen}
      >
        {planet}
        <span className="truncate">{label}</span>
      </button>
    </Crumb>
  )
}

interface CalmSubtaskHeaderProps {
  task: TaskListEntry
  subtask: SubtaskBrief
  parent: SubtaskBrief | undefined
  narrow: boolean
  /** Stop, while the subagent runs in an open session. */
  stop: ReactNode
}

/**
 * A subagent's header: the agent's header row with the agent and any parent
 * subagent as the crumb, then the subagent's name and state; on a phone, Back to its parent.
 */
export function CalmSubtaskHeader({ task, subtask, parent, narrow, stop }: CalmSubtaskHeaderProps) {
  const now = useNow(subtask.status === 'running')
  const back = parentOf(task, parent)
  const title = (
    <>
      <h2 className="min-w-0 truncate font-heading text-subheading dense:text-ui">
        <MarkdownLine text={subtask.description} />
      </h2>
      {!narrow && <SubtaskStateMark status={subtask.status} />}
    </>
  )
  if (narrow) {
    const line = [word(subtask.status), subtaskElapsed(subtask, now), `in ${back.label}`]
    return (
      <CalmPhoneRow
        planet={null}
        back={
          <Button
            variant="ghost"
            className="h-10 shrink-0 px-1.5"
            aria-label={`Back to ${back.label}`}
            onClick={back.open}
          >
            <ChevronLeft className="size-[22px]" />
          </Button>
        }
        title={title}
        line={
          <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
            <StatusGlyph state={SUBTASK_GLYPH[subtask.status]} label={null} />
            <span className="truncate">{line.filter((part) => part !== null).join(' \u00b7 ')}</span>
          </span>
        }
        tools={stop}
      />
    )
  }
  return (
    <CalmHeaderRow
      planet={null}
      crumbs={
        <>
          <CrumbLink
            label={task.title}
            planet={<Planet state={listedStatus(task)} color={task.color} label={null} />}
            onOpen={() => {
              navigate('agents', task.id)
            }}
          />
          {parent !== undefined && <CrumbLink label={back.label} onOpen={back.open} />}
        </>
      }
      title={title}
      tools={stop}
    />
  )
}

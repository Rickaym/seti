import type { ArchivedTaskEntry } from '@seti/shared'
import { memo } from 'react'
import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { VirtualList } from '@/components/VirtualList'
import { useCalmLayout } from '@/components/theme/layout'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { bytesLabel } from '@/panels/resources/format'
import { ArchivedLight } from '@/panels/tasks/StatusPill'
import { ROW, rowHint } from '@/panels/tasks/agent-list'
import { AgentTick } from '@/panels/tasks/calm/AgentTick'
import { CALM_ROW, CALM_SELECTED } from '@/panels/tasks/calm/row-style'

/** An archived row's height before it is measured: one line of text, padding and a border. */
const ROW_PX = 37
const keyOf = (task: ArchivedTaskEntry) => task.id

interface ItemProps {
  task: ArchivedTaskEntry
  selected: boolean
  /** The Calm layout's rounded row, with the archived glyph at its start. */
  calm: boolean
}

/** The selected row: Calm's wash of the agent's colour, else the classic tint or accent. */
const selectedClass = (calm: boolean, task: ArchivedTaskEntry) => {
  if (calm) {
    return CALM_SELECTED
  }
  return task.color === null ? 'bg-accent' : 'agent-tint'
}

const ArchivedListItem = memo(function ArchivedListItemView({ task, selected, calm }: ItemProps) {
  const { files } = task.archive
  const folders = files?.state === 'bundled' ? `, folders ${bytesLabel(files.bytes)}` : ''
  const title = <span className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground">{task.title}</span>
  return (
    <Hint
      slow
      text={`${rowHint(task, task.archive.archived_at)}\n${bytesLabel(task.archive.stored_bytes)} compressed${folders}`}
    >
      <button
        type="button"
        data-task-id={task.id}
        {...agentColorAttr(task.color)}
        onClick={() => {
          navigate('agents', task.id)
        }}
        className={cn(calm ? CALM_ROW : cn(ROW, 'agent-stripe'), selected && selectedClass(calm, task))}
      >
        {calm ? (
          <>
            <AgentTick color={task.color} selected={selected} className="top-2.5" />
            <span className="flex h-5 items-center">
              <StatusGlyph state="archived" />
            </span>
            {title}
          </>
        ) : (
          <>
            {title}
            <ArchivedLight />
          </>
        )}
      </button>
    </Hint>
  )
})

interface ArchivedRowsProps {
  archived: readonly ArchivedTaskEntry[]
  selectedId: string | null
  /** Whether the list loaded, so an empty one says so. */
  loaded: boolean
}

/** The rows of the archived agents; a long list mounts only the rows in view. */
export function ArchivedRows({ archived, selectedId, loaded }: ArchivedRowsProps) {
  const [calm] = useCalmLayout()
  return (
    <>
      {loaded && archived.length === 0 && <p className="p-4 text-sm text-muted-foreground">No archived agents.</p>}
      <VirtualList
        items={archived}
        itemKey={keyOf}
        estimate={ROW_PX}
        label="Archived agents"
        className={cn('min-h-0 flex-1', calm && 'px-2 pt-1')}
      >
        {(task) => <ArchivedListItem task={task} selected={task.id === selectedId} calm={calm} />}
      </VirtualList>
    </>
  )
}

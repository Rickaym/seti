import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { StatusGlyph } from '@/components/StatusGlyph'
import { onRevealNeedsYou } from '@/lib/needs-you'
import { navigate } from '@/lib/route'
import { useOpenFromNeedsYou } from '@/panels/requests/useRequestsPane'
import { HeadingActions } from '@/panels/tasks/ListActions'
import { byState, type AgentRow } from '@/panels/tasks/agent-list'
import type { FolderTree } from '@/panels/tasks/folder-tree'
import { CalmAgentRow } from './CalmAgentRow'
import { FolderTreeView } from './FolderTree'
import { useRowArrows } from './useRowArrows'

const COUNT = 'font-medium text-muted-foreground/80 tabular-nums'

/** Every group heading's text, Needs you included; its diamond alone sets it apart. */
const HEADING = 'flex min-w-0 flex-1 items-center gap-2 text-meta font-semibold text-muted-foreground'

/** A group's sparse label and its count; Needs you leads with the attention diamond. */
function GroupLabel({ label, count, glyph }: { label: string; count: number; glyph?: ReactNode }) {
  return (
    <HeadingActions className="pt-5 pr-1 pb-1.5 pl-2.5">
      <h3 className={HEADING}>
        {glyph}
        {label}
        <span className={COUNT} aria-label={`${String(count)} ${count === 1 ? 'agent' : 'agents'}`}>
          {count}
        </span>
      </h3>
    </HeadingActions>
  )
}

/** A group's rows, a little apart so each name and reason reads on its own. */
const ROWS = 'space-y-0.5'

/** One plain group, the same in the sidebar and on a phone, so the two cannot drift. */
function Group({ label, rows, glyph }: { label: string; rows: ReactNode[]; glyph?: ReactNode }) {
  const section = useRef<HTMLElement>(null)
  const needsYou = glyph !== undefined
  useEffect(
    () =>
      needsYou
        ? onRevealNeedsYou(() => {
            section.current?.scrollIntoView({ block: 'start' })
            section.current?.focus({ preventScroll: true })
          })
        : undefined,
    [needsYou],
  )
  return (
    <section ref={section} aria-label={label} tabIndex={needsYou ? -1 : undefined} className="focus-ring-inset">
      <GroupLabel label={label} count={rows.length} glyph={glyph} />
      <div className={ROWS}>{rows}</div>
    </section>
  )
}

const DIAMOND = <StatusGlyph state="blocked" size="count" label={null} />

const showAgent = (taskId: string) => {
  navigate('agents', taskId)
}

/** The list below Needs you as folders, while an agent of the workspace has one. */
export interface ListFolders {
  tree: FolderTree
  workspaceId: string
  /** Every listed agent, Needs you included. */
  rows: readonly AgentRow[]
  /** Rows drag onto folders, on a desktop. */
  droppable: boolean
}

interface CalmAgentGroupsProps {
  needsYou: readonly AgentRow[]
  others: readonly AgentRow[]
  selectedId: string | null
  draggable: boolean
  archiving: boolean
  folders: ListFolders | null
  /** Shown above the groups, such as the note that nothing matches the filter. */
  children?: ReactNode
}

/** The agent list: Needs you, then Running and Idle as plain groups, or the folders. */
export function CalmAgentGroups({
  needsYou,
  others,
  selectedId,
  draggable,
  archiving,
  folders,
  children,
}: CalmAgentGroupsProps) {
  const { running, idle } = useMemo(() => byState(others), [others])
  const scroller = useRef<HTMLDivElement>(null)
  useRowArrows(scroller)
  const fromNeedsYou = useOpenFromNeedsYou()
  const latest = useRef(fromNeedsYou)
  useLayoutEffect(() => {
    latest.current = fromNeedsYou
  })
  const openFromTray = useCallback((taskId: string) => {
    latest.current(taskId)
  }, [])
  const rowOf = (place: 'list' | 'needsYou') => (row: AgentRow) => (
    <CalmAgentRow
      key={row.task.id}
      row={row}
      selected={row.task.id === selectedId}
      draggable={draggable || folders?.droppable === true}
      place={place}
      archiving={archiving}
      onOpen={place === 'needsYou' ? openFromTray : showAgent}
    />
  )
  return (
    <div ref={scroller} data-calm-agents="" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {children}
      {needsYou.length > 0 && <Group label="Needs you" glyph={DIAMOND} rows={needsYou.map(rowOf('needsYou'))} />}
      {folders === null ? (
        <>
          {running.length > 0 && <Group label="Running" rows={running.map(rowOf('list'))} />}
          {idle.length > 0 && <Group label="Idle" rows={idle.map(rowOf('list'))} />}
        </>
      ) : (
        <FolderTreeView
          tree={folders.tree}
          workspaceId={folders.workspaceId}
          rows={folders.rows}
          rowOf={rowOf('list')}
          selectedId={selectedId}
          droppable={folders.droppable}
        />
      )}
    </div>
  )
}

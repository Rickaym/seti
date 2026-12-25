import { FOLDER_NAME_MAX, folderKey } from '@seti/shared'
import { ChevronRight } from 'lucide-react'
import { useEffect, useState, type DragEvent, type ReactNode } from 'react'
import { InlineEdit } from '@/components/InlineEdit'
import { StatusGlyph } from '@/components/StatusGlyph'
import { Reveal } from '@/components/motion/Reveal'
import { CHEVRON_TURN } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { AGENT_DRAG_TYPE, type AgentRow } from '@/panels/tasks/agent-list'
import { foldId, setFolded, useFolded } from '@/panels/tasks/folder-folds'
import { parentFolder, type FolderNode, type FolderTree } from '@/panels/tasks/folder-tree'
import { moveToFolder, renameListFolder } from '@/panels/tasks/list-folder-actions'
import { FolderContextMenu, FolderMore } from './FolderMenu'

const COUNT = 'font-medium text-muted-foreground/80 tabular-nums'

/** A folder's rows and folders hang from a guide under its chevron. */
const INSIDE = 'ml-[17px] space-y-0.5 border-l border-border pl-1'

const agentsWord = (count: number) => `${String(count)} ${count === 1 ? 'agent' : 'agents'}`

/** What every folder of the tree shares. */
interface TreeContext {
  workspaceId: string
  folded: ReadonlySet<string>
  rowOf: (row: AgentRow) => ReactNode
  /** Moves the dragged agent; absent where rows do not drag, as on a phone. */
  onDrop: ((agentId: string, folder: string | null) => void) | null
}

/** Takes an agent row dropped here, and says while one is over it. */
function useAgentDrop(onDrop: (agentId: string) => void, enabled: boolean) {
  const [over, setOver] = useState(false)
  const carries = (event: DragEvent) => enabled && event.dataTransfer.types.includes(AGENT_DRAG_TYPE)
  const handlers = {
    onDragOver: (event: DragEvent) => {
      if (carries(event)) {
        event.preventDefault()
        event.stopPropagation()
        setOver(true)
      }
    },
    onDragLeave: (event: DragEvent) => {
      const to = event.relatedTarget
      if (!(to instanceof Node && event.currentTarget.contains(to))) {
        setOver(false)
      }
    },
    onDrop: (event: DragEvent) => {
      setOver(false)
      if (carries(event)) {
        event.preventDefault()
        event.stopPropagation()
        onDrop(event.dataTransfer.getData(AGENT_DRAG_TYPE))
      }
    },
  }
  return { over, handlers }
}

async function renameFolder(workspaceId: string, node: FolderNode, name: string, folded: boolean): Promise<void> {
  const to = await renameListFolder(workspaceId, node.path, name)
  if (to !== null && folded) {
    setFolded(foldId(workspaceId, folderKey(to)), true)
  }
}

/** The folder's count, and a diamond with how many inside need the user. */
function FolderCounts({ node }: { node: FolderNode }) {
  return (
    <>
      <span className={COUNT} aria-label={agentsWord(node.count)}>
        {node.count}
      </span>
      {node.needsYou > 0 && (
        <span
          data-folder-needs-you=""
          aria-label={`${String(node.needsYou)} ${node.needsYou === 1 ? 'needs' : 'need'} you`}
          className="flex items-center gap-1 font-medium text-attention tabular-nums"
        >
          <StatusGlyph state="blocked" size="count" label={null} />
          {node.needsYou}
        </span>
      )}
    </>
  )
}

/** A folder's heading: its chevron, name and counts fold it; its menu renames it. */
function FolderHeading({
  node,
  open,
  over,
  context,
}: {
  node: FolderNode
  open: boolean
  over: boolean
  context: TreeContext
}) {
  const [renaming, setRenaming] = useState(false)
  const id = foldId(context.workspaceId, node.key)
  const rename = () => {
    setRenaming(true)
  }
  return (
    <FolderContextMenu onRename={rename}>
      <div
        data-folder-heading=""
        className={cn('group/heading flex items-center gap-1 rounded-lg pr-1', over && 'bg-accent')}
      >
        {renaming ? (
          <InlineEdit
            value={node.name}
            label="Folder name"
            maxLength={FOLDER_NAME_MAX}
            className="ml-1 h-7 text-ui"
            onDone={(next) => {
              setRenaming(false)
              if (next !== null) {
                void renameFolder(context.workspaceId, node, next, !open)
              }
            }}
          />
        ) : (
          <button
            type="button"
            data-row-nav=""
            aria-expanded={open}
            onClick={() => {
              setFolded(id, open)
            }}
            className="focus-ring-inset flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2.5 text-left text-meta font-semibold text-muted-foreground transition-colors hover:bg-accent pointer-coarse:min-h-11"
          >
            <ChevronRight aria-hidden className={cn('size-3.5 shrink-0', CHEVRON_TURN, open && 'rotate-90')} />
            <span className="min-w-0 truncate">{node.name}</span>
            <FolderCounts node={node} />
          </button>
        )}
        {!renaming && <FolderMore name={node.name} onRename={rename} />}
      </div>
    </FolderContextMenu>
  )
}

function FolderSection({ node, context }: { node: FolderNode; context: TreeContext }) {
  const open = !context.folded.has(foldId(context.workspaceId, node.key))
  const drop = useAgentDrop((agentId) => {
    context.onDrop?.(agentId, node.path)
  }, context.onDrop !== null)
  return (
    <section aria-label={`Folder ${node.path}`} data-folder={node.key} {...drop.handlers}>
      <FolderHeading node={node} open={open} over={drop.over} context={context} />
      <Reveal open={open} className={INSIDE}>
        {node.folders.map((child) => (
          <FolderSection key={child.key} node={child} context={context} />
        ))}
        {node.rows.map(context.rowOf)}
      </Reveal>
    </section>
  )
}

/** Opens the open agent's folder, and the one above it, whenever the user goes to an agent. */
function useOpenSelected(workspaceId: string, selected: AgentRow['task'] | null): void {
  const id = selected?.id ?? null
  const folder = selected?.folder ?? null
  useEffect(() => {
    if (id === null || folder === null) {
      return
    }
    const parent = parentFolder(folder)
    for (const path of parent === null ? [folder] : [parent, folder]) {
      setFolded(foldId(workspaceId, folderKey(path)), false)
    }
  }, [workspaceId, id, folder])
}

interface FolderTreeProps {
  tree: FolderTree
  workspaceId: string
  rowOf: (row: AgentRow) => ReactNode
  /** Every listed agent, to find the one dropped and the open one. */
  rows: readonly AgentRow[]
  selectedId: string | null
  /** Rows drag onto folders, and out of them onto the agents in none. */
  droppable: boolean
}

/** The agents below Needs you as folders, alphabetically, then the agents in none. */
export function FolderTreeView({ tree, workspaceId, rowOf, rows, selectedId, droppable }: FolderTreeProps) {
  const folded = useFolded()
  useOpenSelected(workspaceId, rows.find((row) => row.task.id === selectedId)?.task ?? null)
  const onDrop = (agentId: string, folder: string | null) => {
    const task = rows.find((row) => row.task.id === agentId)?.task
    if (task !== undefined && folderKey(task.folder ?? '') !== folderKey(folder ?? '')) {
      void moveToFolder(task, folder)
    }
  }
  const context: TreeContext = { workspaceId, folded, rowOf, onDrop: droppable ? onDrop : null }
  const loose = useAgentDrop((agentId) => {
    onDrop(agentId, null)
  }, droppable)
  return (
    <div data-folder-tree="" {...loose.handlers} className="min-h-16 flex-1 space-y-0.5 pt-4">
      {tree.folders.map((node) => (
        <FolderSection key={node.key} node={node} context={context} />
      ))}
      {tree.loose.length > 0 && (
        <div
          role="group"
          aria-label="No folder"
          className={cn('space-y-0.5 rounded-lg pt-3', loose.over && 'bg-accent/50')}
        >
          {tree.loose.map(rowOf)}
        </div>
      )}
    </div>
  )
}

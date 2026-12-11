import type { WorkspaceEntry } from '@seti/shared'
import { ChevronDown, ChevronsUpDown, Layers, Pencil, Plus, Trash2 } from 'lucide-react'
import { useId, useMemo, useState, type ComponentProps } from 'react'
import { Hint } from '@/components/Hint'
import { NeedsYouCount } from '@/components/NeedsYouCount'
import { useCalmLayout } from '@/components/theme/layout'
import { useConfirm } from '@/components/ui/confirm-context'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTasks } from '@/hooks/useTasks'
import { cn } from '@/lib/utils'
import { WorkspaceNameDialog } from './WorkspaceNameDialog'
import { createWorkspace, deleteWorkspace, renameWorkspace, switchWorkspace } from './workspace-actions'
import { needsYouByWorkspace, needsYouElsewhere } from './workspace-store'

type Naming = { kind: 'new' } | { kind: 'rename'; workspace: WorkspaceEntry }

const needLabel = (count: number) => `${String(count)} ${count === 1 ? 'needs' : 'need'} you`

const elsewhereLabel = (count: number) =>
  `${needLabel(count)} in ${count === 1 ? 'another workspace' : 'other workspaces'}`

/** Opens the dialog that names a new workspace, from the switcher or the palette. */
export function NewWorkspaceDialog({ onClose }: { onClose: () => void }) {
  return (
    <WorkspaceNameDialog
      title="New workspace"
      initial=""
      confirmLabel="Create"
      onSubmit={createWorkspace}
      onClose={onClose}
    />
  )
}

interface SwitcherButtonProps extends ComponentProps<'button'> {
  name: string
  /** Agents that need the user in other workspaces. */
  elsewhere: number
  calm: boolean
}

/** The shown workspace's name; in Calm one quiet row like the sections, with the diamond count. */
function SwitcherButton({ name, elsewhere, calm, className, ...trigger }: SwitcherButtonProps) {
  const countId = useId()
  const count = calm ? (
    <span data-needs-you-elsewhere className="flex shrink-0">
      <NeedsYouCount count={elsewhere} description={elsewhereLabel(elsewhere)} id={countId} />
    </span>
  ) : (
    <span data-needs-you-elsewhere className="shrink-0 text-2xs text-muted-foreground tabular-nums">
      {elsewhere}
    </span>
  )
  const Chevron = calm ? ChevronDown : ChevronsUpDown
  return (
    <button
      type="button"
      {...trigger}
      aria-label={`Workspace: ${name}`}
      aria-description={elsewhere > 0 ? elsewhereLabel(elsewhere) : undefined}
      data-workspace-switcher=""
      className={cn(
        'focus-ring flex w-full min-w-0 items-center text-left font-medium hover:bg-accent pointer-coarse:min-h-11',
        calm ? 'h-9 gap-3 rounded-lg px-2.5 text-sm' : 'gap-1.5 px-1.5 py-1 text-xs',
        className,
      )}
    >
      <Layers className={cn('shrink-0 text-muted-foreground', calm ? 'size-[18px]' : 'size-3.5')} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {elsewhere > 0 && count}
      <Chevron className={cn('shrink-0 text-muted-foreground', calm ? 'size-4' : 'size-3.5')} aria-hidden />
    </button>
  )
}

interface WorkspaceSwitcherProps {
  workspaces: readonly WorkspaceEntry[]
  current: WorkspaceEntry | null
}

/** The workspace the agent list shows, with the others, new, rename and delete in its menu. */
export function WorkspaceSwitcher({ workspaces, current }: WorkspaceSwitcherProps) {
  const confirm = useConfirm()
  const { tasks } = useTasks()
  const waiting = useMemo(() => needsYouByWorkspace(tasks), [tasks])
  const elsewhere = needsYouElsewhere(waiting, current?.id ?? null)
  const [naming, setNaming] = useState<Naming | null>(null)
  const name = current?.name ?? 'Workspace'
  const [calm] = useCalmLayout()

  const remove = async (workspace: WorkspaceEntry) => {
    const ok = await confirm({
      title: 'Delete workspace',
      message: `Delete the workspace "${workspace.name}"?`,
      detail: 'Seti deletes only an empty workspace; move or delete its agents first, archived ones included.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    })
    if (ok) {
      await deleteWorkspace(workspace)
    }
  }

  return (
    <div className={calm ? 'px-2 pt-2' : 'border-b border-border px-1.5 py-1'}>
      <DropdownMenu modal={false}>
        <Hint text={elsewhere > 0 ? `Switch workspace; ${elsewhereLabel(elsewhere)}` : 'Switch workspace'}>
          <DropdownMenuTrigger asChild>
            <SwitcherButton name={name} elsewhere={elsewhere} calm={calm} />
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width) max-w-[min(20rem,90vw)]">
          <DropdownMenuRadioGroup
            value={current?.id ?? ''}
            onValueChange={(id) => {
              if (id !== current?.id) {
                switchWorkspace(id)
              }
            }}
          >
            {workspaces.map((workspace) => {
              const count = workspace.id === current?.id ? 0 : (waiting.get(workspace.id) ?? 0)
              return (
                <DropdownMenuRadioItem
                  key={workspace.id}
                  value={workspace.id}
                  aria-label={count > 0 ? `${workspace.name}, ${needLabel(count)}` : workspace.name}
                >
                  <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                  {count > 0 && (
                    <Hint text={`${needLabel(count)} in ${workspace.name}`} side="right">
                      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{count}</span>
                    </Hint>
                  )}
                </DropdownMenuRadioItem>
              )
            })}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              setNaming({ kind: 'new' })
            }}
          >
            <Plus />
            New workspace
          </DropdownMenuItem>
          {current !== null && (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  setNaming({ kind: 'rename', workspace: current })
                }}
              >
                <Pencil />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => void remove(current)}>
                <Trash2 />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {naming?.kind === 'new' && (
        <NewWorkspaceDialog
          onClose={() => {
            setNaming(null)
          }}
        />
      )}
      {naming?.kind === 'rename' && (
        <WorkspaceNameDialog
          title="Rename workspace"
          initial={naming.workspace.name}
          confirmLabel="Save"
          onSubmit={async (next) => renameWorkspace(naming.workspace.id, next)}
          onClose={() => {
            setNaming(null)
          }}
        />
      )}
    </div>
  )
}

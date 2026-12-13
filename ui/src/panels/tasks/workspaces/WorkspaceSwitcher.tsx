import type { WorkspaceEntry } from '@seti/shared'
import { ChevronDown, Layers, Pencil, Plus, Trash2 } from 'lucide-react'
import { useId, useMemo, useState, type ComponentProps } from 'react'
import { Hint } from '@/components/Hint'
import { NeedsYouCount } from '@/components/NeedsYouCount'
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
  shape: SwitcherShape
  /** Whether there are other workspaces to switch to, which the chevron promises. */
  choices: boolean
}

/** A sidebar row like the section rows, or the title of the phone's Agents page. */
type SwitcherShape = 'row' | 'title'

const BUTTON: Record<SwitcherShape, string> = {
  row: 'h-9 gap-3 rounded-lg px-2.5 text-ui text-foreground/85 hover:bg-accent hover:text-foreground',
  title: 'h-10 gap-1.5 rounded-md font-heading text-subheading',
}

const WRAP: Record<SwitcherShape, string> = {
  row: 'px-2 pt-2',
  title: 'min-w-0',
}

const MENU: Record<SwitcherShape, string> = {
  row: 'w-(--radix-dropdown-menu-trigger-width)',
  title: 'min-w-64',
}

/** The shown workspace's name, one quiet row like the sections, with the diamond count. */
function SwitcherButton({ name, elsewhere, shape, choices, className, ...trigger }: SwitcherButtonProps) {
  const countId = useId()
  const count = (
    <span data-needs-you-elsewhere className="flex shrink-0">
      <NeedsYouCount count={elsewhere} description={elsewhereLabel(elsewhere)} id={countId} />
    </span>
  )
  return (
    <button
      type="button"
      {...trigger}
      aria-label={`Workspace: ${name}`}
      aria-description={elsewhere > 0 ? elsewhereLabel(elsewhere) : undefined}
      data-workspace-switcher=""
      className={cn(
        'focus-ring flex min-w-0 items-center text-left pointer-coarse:min-h-11 pointer-coarse:min-w-11',
        shape === 'title' ? 'max-w-full' : 'w-full',
        BUTTON[shape],
        className,
      )}
    >
      {shape !== 'title' && <Layers className="size-[18px] shrink-0 text-muted-foreground" aria-hidden />}
      <span className={cn('min-w-0 truncate', shape !== 'title' && 'flex-1')}>{name}</span>
      {elsewhere > 0 && count}
      {(choices || shape !== 'title') && <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
    </button>
  )
}

interface WorkspaceSwitcherProps {
  workspaces: readonly WorkspaceEntry[]
  current: WorkspaceEntry | null
  /** As the title of the phone's Agents header, in place of its own row. */
  inTitle?: boolean
}

/** The workspace the agent list shows, with the others, new, rename and delete in its menu. */
export function WorkspaceSwitcher({ workspaces, current, inTitle = false }: WorkspaceSwitcherProps) {
  const confirm = useConfirm()
  const { tasks } = useTasks()
  const waiting = useMemo(() => needsYouByWorkspace(tasks), [tasks])
  const elsewhere = needsYouElsewhere(waiting, current?.id ?? null)
  const [naming, setNaming] = useState<Naming | null>(null)
  const name = current?.name ?? 'Workspace'
  const shape: SwitcherShape = inTitle ? 'title' : 'row'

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
    <div className={WRAP[shape]}>
      <DropdownMenu modal={false}>
        <Hint text={elsewhere > 0 ? `Switch workspace; ${elsewhereLabel(elsewhere)}` : 'Switch workspace'}>
          <DropdownMenuTrigger asChild>
            <SwitcherButton name={name} elsewhere={elsewhere} shape={shape} choices={workspaces.length > 1} />
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="start" className={cn(MENU[shape], 'max-w-[min(20rem,90vw)]')}>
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

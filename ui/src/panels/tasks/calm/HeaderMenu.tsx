import type { SubtaskBrief, TaskListEntry } from '@seti/shared'
import { Ellipsis, FolderInput, GitPullRequestCreateArrow, Network, Settings } from 'lucide-react'
import { Fragment, useRef, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useSubagentRows } from '@/hooks/useSubagentRows'
import { refreshTasks } from '@/hooks/useTasks'
import { subagentMarks, type SubagentRow } from '@/lib/subagent-rows'
import { subagentsLabel } from '@/lib/subtasks'
import { useModHeaderActions } from '@/mods/header-commands'
import { useModAgentActions } from '@/mods/useModCommands'
import { ActionItem } from '@/panels/tasks/AgentMenu'
import { FolderPicker } from '@/panels/tasks/MoveToFolder'
import { PrPicker } from '@/panels/tasks/PrPicker'
import { SubagentsBody } from '@/panels/tasks/SubagentStrip'
import { agentActions, type ActionHandlers, type AgentAction, type Running } from '@/panels/tasks/agent-actions'
import { useExports } from '@/panels/tasks/agent-exports'
import type { AgentFrame } from '@/panels/tasks/agent-frame'
import { MOVE_TO_FOLDER } from '@/panels/tasks/list-folder-actions'
import { useModTabActions } from '@/panels/tasks/mod-tab-actions'
import { prsPath } from '@/panels/tasks/pr-links'

/** What a row of the menu opens beside it once the menu has closed, anchored to its button. */
type Side = 'subagents' | 'link' | 'folder' | null

const SIDE_LABELS = { subagents: 'Subagents', link: 'Link PR', folder: MOVE_TO_FOLDER } as const

/** What opens once the menu has closed: a side popover, or the agent's settings. */
type Pending = Side | 'settings'

/** The Subagents row, while the agent has any. */
function subagentsRow(rows: readonly SubagentRow[], open: () => void): AgentAction[] {
  if (rows.length === 0) {
    return []
  }
  const label = `Subagents, ${subagentsLabel(subagentMarks(rows))}`
  return [{ label: 'Subagents', icon: Network, detail: String(rows.length), ariaLabel: label, onSelect: open }]
}

interface HeaderMenuProps {
  task: TaskListEntry
  subtasks: readonly SubtaskBrief[]
  running: Running
  on: ActionHandlers
  /** The frame the header shows in, which has no Files button or cog and adds its own rows. */
  frame?: AgentFrame | null
}

/**
 * Every header action but Files, which keeps its button outside a frame; Link PR goes before
 * stopping work, and in a frame Settings ends the agent's rows.
 */
function menuRows({ task, running, on, frame = null }: HeaderMenuProps, extra: AgentAction[], tail: AgentAction[]) {
  const all = agentActions(task, running, on, extra)
  const rows = frame === null ? all.filter((action) => action.onSelect !== on.files) : all
  const stop = rows.findIndex((action) => action.onSelect === on.endBackground)
  return stop === -1 ? [...rows, ...tail] : rows.toSpliced(stop, 0, ...tail)
}

/**
 * The agent header's More menu: mods' views and commands, Subagents, Find, Processes, Pin,
 * Rename, Link PR and Stop background work. Subagents and Link PR open beside the button. In a
 * frame it also holds Files and Settings, then the frame's own rows.
 */
export function HeaderMenu(props: HeaderMenuProps) {
  const { task, subtasks, running, on, frame = null } = props
  const [side, setSide] = useState<Side>(null)
  useExports()
  const chosen = useRef(false)
  const [pending, setPending] = useState<Pending>(null)
  const rows = useSubagentRows(task.id, subtasks)
  const mods = [...useModTabActions(task.id), ...useModHeaderActions(task.id), ...useModAgentActions(task.id)]
  const link: AgentAction = {
    label: 'Link PR',
    icon: GitPullRequestCreateArrow,
    onSelect: () => {
      setPending('link')
    },
  }
  const folder: AgentAction = {
    label: MOVE_TO_FOLDER,
    icon: FolderInput,
    onSelect: () => {
      setPending('folder')
    },
  }
  const subagents = subagentsRow(rows, () => {
    setPending('subagents')
  })
  const settings: AgentAction = {
    label: 'Settings',
    icon: Settings,
    onSelect: () => {
      setPending('settings')
    },
  }
  const actions = menuRows(props, [...mods, ...subagents], frame === null ? [folder, link] : [folder, link, settings])
  const frameRows = frame?.menu ?? []
  const close = () => {
    setSide(null)
  }
  const busy = running.processes > 0 || running.background > 0
  return (
    <Popover
      open={side !== null}
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => {
          if (open) {
            chosen.current = false
          }
        }}
      >
        <Hint text="More actions">
          <PopoverAnchor asChild>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="relative text-muted-foreground"
                aria-label="More actions"
              >
                <Ellipsis />
                {busy && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-running" />}
              </Button>
            </DropdownMenuTrigger>
          </PopoverAnchor>
        </Hint>
        <DropdownMenuContent
          align="end"
          className="min-w-52"
          onCloseAutoFocus={(event) => {
            if (chosen.current) {
              event.preventDefault()
            }
            if (pending === 'settings') {
              on.settings()
            } else {
              setSide(pending)
            }
            setPending(null)
          }}
        >
          {[...actions, ...frameRows].map((action, n) => (
            <Fragment key={action.label}>
              {n === actions.length && <DropdownMenuSeparator />}
              <ActionItem
                action={action}
                onPick={(run) => {
                  chosen.current = true
                  run()
                }}
              />
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent
        align="end"
        aria-label={side === null ? undefined : SIDE_LABELS[side]}
        data-testid={side === 'subagents' ? 'subagents-popover' : undefined}
        className={side === 'link' ? 'w-96 rounded-xl' : 'w-96 gap-0 overflow-hidden rounded-xl p-0'}
      >
        {side === 'folder' && <FolderPicker task={task} onDone={close} />}
        {side === 'subagents' && <SubagentsBody taskId={task.id} rows={rows} onPick={close} />}
        {side === 'link' && (
          <PrPicker
            task={task}
            path={prsPath(task.id)}
            linked={task.pr_urls}
            onLinked={() => {
              close()
              refreshTasks()
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}

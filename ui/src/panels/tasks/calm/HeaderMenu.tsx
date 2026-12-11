import type { SubtaskBrief, TaskListEntry } from '@seti/shared'
import { Ellipsis, GitPullRequestCreateArrow, Network } from 'lucide-react'
import { useRef, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useSubagentRows } from '@/hooks/useSubagentRows'
import { refreshTasks } from '@/hooks/useTasks'
import { subagentMarks, type SubagentRow } from '@/lib/subagent-rows'
import { subagentsLabel } from '@/lib/subtasks'
import { useModHeaderActions } from '@/mods/header-commands'
import { useModAgentActions } from '@/mods/useModCommands'
import { ActionItem } from '@/panels/tasks/AgentMenu'
import { PrPicker } from '@/panels/tasks/PrPicker'
import { SubagentsBody } from '@/panels/tasks/SubagentStrip'
import { agentActions, type ActionHandlers, type AgentAction, type Running } from '@/panels/tasks/agent-actions'
import { useModTabActions } from '@/panels/tasks/mod-tab-actions'
import { prsPath } from '@/panels/tasks/pr-links'

/** What a row of the menu opens beside it once the menu has closed, anchored to its button. */
type Side = 'subagents' | 'link' | null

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
}

/** Every header action but Files, which keeps its button; Link PR goes before stopping work. */
function menuRows({ task, running, on }: HeaderMenuProps, extra: AgentAction[], link: AgentAction) {
  const rows = agentActions(task, running, on, extra).filter((action) => action.onSelect !== on.files)
  const stop = rows.findIndex((action) => action.onSelect === on.endBackground)
  return stop === -1 ? [...rows, link] : rows.toSpliced(stop, 0, link)
}

/**
 * The Calm header's More menu: mods' views and commands, Subagents, Find, Processes, Pin,
 * Rename, Link PR and Stop background work. Subagents and Link PR open beside the button.
 */
export function HeaderMenu(props: HeaderMenuProps) {
  const { task, subtasks, running } = props
  const [side, setSide] = useState<Side>(null)
  const chosen = useRef(false)
  const [pending, setPending] = useState<Side>(null)
  const rows = useSubagentRows(task.id, subtasks)
  const mods = [...useModTabActions(task.id), ...useModHeaderActions(task.id), ...useModAgentActions(task.id)]
  const link: AgentAction = {
    label: 'Link PR',
    icon: GitPullRequestCreateArrow,
    onSelect: () => {
      setPending('link')
    },
  }
  const subagents = subagentsRow(rows, () => {
    setPending('subagents')
  })
  const actions = menuRows(props, [...mods, ...subagents], link)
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
          className="min-w-52 rounded-xl"
          onCloseAutoFocus={(event) => {
            if (chosen.current) {
              event.preventDefault()
            }
            setSide(pending)
            setPending(null)
          }}
        >
          {actions.map((action) => (
            <ActionItem
              key={action.label}
              action={action}
              onPick={(run) => {
                chosen.current = true
                run()
              }}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent
        align="end"
        aria-label={side === 'link' ? 'Link PR' : 'Subagents'}
        className={side === 'link' ? 'w-96 rounded-xl' : 'w-96 gap-0 rounded-xl p-0'}
      >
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

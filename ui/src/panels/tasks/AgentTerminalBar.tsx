import type { TerminalRef } from '@seti/shared'
import { House, Plus, Terminal as TerminalIcon, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { TerminalActions } from '@/panels/tasks/TerminalActions'
import { TerminalName } from '@/panels/terminal/TerminalName'
import type { ShellWhere } from '@/panels/terminal/useTerminalSocket'

/** A level under the panel's tabs, so its selected tab is quieter: a fill with no edge. */
const SUB_TAB =
  'focus-ring-inset inline-flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors pointer-coarse:h-11 hover:text-foreground aria-selected:bg-accent aria-selected:text-foreground [&_svg]:size-3.5'

const ICON = 'shrink-0 text-muted-foreground pointer-coarse:size-11 hover:text-foreground'

const HOME_HINT = 'Your home folder on this machine, as you, outside every sandbox'
const HOME_NEW = 'A new shell in your home folder on this machine, as you, outside every sandbox'

/** The shown shell's hint also says its folder, and whether that is inside the agent's sandbox. */
function shownHint(hint: string, terminal: TerminalRef, where: ShellWhere | null): string {
  if (where === null) {
    return hint
  }
  if (terminal.task === null) {
    return `${hint}: ${where.cwd}`
  }
  return `${where.sandboxed ? "In the agent's sandbox" : 'On this machine'}: ${where.cwd}`
}

interface SubTabProps {
  terminal: TerminalRef
  selected: boolean
  hint: string
  onPick: () => void
  onClose: () => void
}

/** A terminal's tab; the shown one scrolls into view and carries its own Close for its shell. */
function SubTab({ terminal, selected, hint, onPick, onClose }: SubTabProps) {
  const home = terminal.task === null
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (selected) {
      box.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [selected])
  return (
    <span ref={box} className="relative flex shrink-0">
      <Hint slow text={hint}>
        <button
          type="button"
          role="tab"
          aria-selected={selected}
          className={cn(SUB_TAB, selected && 'pr-7 pointer-coarse:pr-11')}
          onClick={onPick}
        >
          {home ? <House aria-hidden className="text-warning-text" /> : <TerminalIcon aria-hidden />}
          <span className="truncate">{terminal.name}</span>
        </button>
      </Hint>
      {selected && (
        <Hint text="Close and end the shell">
          <button
            type="button"
            aria-label="Close terminal"
            className="focus-ring absolute top-1/2 right-1 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:bg-background hover:text-foreground pointer-coarse:right-0 pointer-coarse:size-11 [&_svg]:size-3.5"
            onClick={onClose}
          >
            <X aria-hidden />
          </button>
        </Hint>
      )}
    </span>
  )
}

/** The plus: a menu of this agent's folder and the home folder, or Home alone with no agent. */
function NewTerminal({ agent, onNew, onHome }: { agent: string | null; onNew: () => void; onHome: () => void }) {
  if (agent === null) {
    return (
      <Hint text={HOME_NEW}>
        <Button variant="ghost" size="icon-sm" aria-label="New terminal" className={ICON} onClick={onHome}>
          <Plus />
        </Button>
      </Hint>
    )
  }
  return (
    <DropdownMenu>
      <Hint text="New terminal">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="New terminal" className={ICON}>
            <Plus />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" className="max-w-64">
        <Hint side="right" text={`A new shell in ${agent}'s folder`}>
          <DropdownMenuItem onSelect={onNew}>
            <TerminalIcon />
            This agent
          </DropdownMenuItem>
        </Hint>
        <Hint side="right" text={HOME_NEW}>
          <DropdownMenuItem onSelect={onHome}>
            <House className="text-warning-text" />
            Home
          </DropdownMenuItem>
        </Hint>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What the bar's tabs and buttons do with a terminal. */
interface TerminalBarActions {
  pick: (terminal: TerminalRef) => void
  newHere: () => void
  newHome: () => void
  close: (terminal: TerminalRef) => void
  rename: (terminal: TerminalRef, name: string) => void
  find: (terminal: TerminalRef) => void
  restart: (terminal: TerminalRef) => void
}

interface AgentTerminalBarProps {
  /** The agent's name, or null where only the home folder's terminals show. */
  agent: string | null
  mine: readonly TerminalRef[]
  homes: readonly TerminalRef[]
  current: TerminalRef | null
  /** Where the shown shell runs, once it has said so. */
  where: ShellWhere | null
  /** A phone's bar, which folds more of the shown terminal's actions into its menu. */
  narrow: boolean
  /** Inside a frame that draws the row, so the bar adds no edge or padding of its own. */
  inline?: boolean
  on: TerminalBarActions
}

/**
 * The agent's terminals, then the home folder's, as sub-tabs, then one plus that starts either;
 * the shown terminal's actions sit at the end.
 */
export function AgentTerminalBar(props: AgentTerminalBarProps) {
  const { agent, mine, homes, current, where, narrow, inline = false, on } = props
  const [editing, setEditing] = useState<string | null>(null)
  const tab = (terminal: TerminalRef, hint: string) =>
    editing === terminal.id ? (
      <TerminalName
        key={terminal.id}
        name={terminal.name}
        label="Terminal name"
        onCommit={(name) => {
          on.rename(terminal, name)
        }}
        onDone={() => {
          setEditing(null)
        }}
        className="h-7 w-40 pointer-coarse:h-11"
      />
    ) : (
      <SubTab
        key={terminal.id}
        terminal={terminal}
        selected={terminal.id === current?.id}
        hint={terminal.id === current?.id ? shownHint(hint, terminal, where) : hint}
        onPick={() => {
          on.pick(terminal)
        }}
        onClose={() => {
          on.close(terminal)
        }}
      />
    )
  return (
    <div
      className={cn(
        'flex items-center gap-1',
        inline ? 'min-w-0 flex-1' : 'shrink-0 border-b border-border px-2 py-1 typing:not-focus-within:hidden',
      )}
    >
      <div role="tablist" aria-label="Terminals" className="flex min-w-0 items-center gap-1 overflow-x-auto p-px">
        {mine.map((terminal) => tab(terminal, `In ${agent ?? 'the agent'}'s folder`))}
        {mine.length > 0 && homes.length > 0 && <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />}
        {homes.map((terminal) => tab(terminal, HOME_HINT))}
      </div>
      <NewTerminal agent={agent} onNew={on.newHere} onHome={on.newHome} />
      {inline && !narrow && current !== null && (
        <span className="ml-auto w-16 shrink-0 truncate text-right text-meta text-muted-foreground" title={where?.cwd}>
          {where !== null && (where.sandboxed ? 'Sandbox' : 'Host')}
        </span>
      )}
      {current !== null && (
        <TerminalActions
          terminal={current}
          narrow={narrow}
          on={{
            find: () => {
              on.find(current)
            },
            restart: () => {
              on.restart(current)
            },
            rename: () => {
              setEditing(current.id)
            },
          }}
        />
      )}
    </div>
  )
}

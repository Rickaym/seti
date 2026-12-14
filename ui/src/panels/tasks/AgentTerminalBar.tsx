import type { TerminalRef } from '@seti/shared'
import { EllipsisVertical, House, Pencil, Plus, Search, Terminal as TerminalIcon, X } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { ModTerminalActions } from '@/mods/ModTerminalActions'
import { TerminalName } from '@/panels/terminal/TerminalName'
import type { ShellWhere } from '@/panels/terminal/useTerminalSocket'

const SUB_TAB =
  'inline-flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground pointer-coarse:h-11 hover:text-foreground aria-selected:bg-accent aria-selected:text-foreground aria-selected:ring-1 aria-selected:ring-border [&_svg]:size-3.5'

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

/** A terminal's tab; the shown one carries its own Close, so it is clear which shell it ends. */
function SubTab({ terminal, selected, hint, onPick, onClose }: SubTabProps) {
  const home = terminal.task === null
  return (
    <span className="relative flex shrink-0">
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

/** The shown terminal's own actions: mods' icons, then Find and Rename in a menu. */
function ShownActions({ terminal, onFind, onRename }: { terminal: string; onFind: () => void; onRename: () => void }) {
  return (
    <div className="ml-auto flex shrink-0 items-center gap-0.5">
      <ModTerminalActions terminal={terminal} />
      <DropdownMenu modal={false}>
        <Hint text="More terminal actions">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="More terminal actions" className={ICON}>
              <EllipsisVertical />
            </Button>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onFind}>
            <Search />
            Find
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onRename}>
            <Pencil />
            Rename
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** What the bar's tabs and buttons do with a terminal. */
export interface TerminalBarActions {
  pick: (terminal: TerminalRef) => void
  newHere: () => void
  newHome: () => void
  close: (terminal: TerminalRef) => void
  rename: (terminal: TerminalRef, name: string) => void
  find: (terminal: TerminalRef) => void
}

interface AgentTerminalBarProps {
  /** The agent's name, or null where only the home folder's terminals show. */
  agent: string | null
  mine: readonly TerminalRef[]
  homes: readonly TerminalRef[]
  current: TerminalRef | null
  /** Where the shown shell runs, once it has said so. */
  where: ShellWhere | null
  on: TerminalBarActions
}

/**
 * The agent's terminals, then the home folder's, as sub-tabs, then one plus that starts either;
 * the shown terminal's actions sit at the end.
 */
export function AgentTerminalBar({ agent, mine, homes, current, where, on }: AgentTerminalBarProps) {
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
    <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
      <div role="tablist" aria-label="Terminals" className="flex min-w-0 items-center gap-1 overflow-x-auto p-px">
        {mine.map((terminal) => tab(terminal, `In ${agent ?? 'the agent'}'s folder`))}
        {mine.length > 0 && homes.length > 0 && <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />}
        {homes.map((terminal) => tab(terminal, HOME_HINT))}
      </div>
      <NewTerminal agent={agent} onNew={on.newHere} onHome={on.newHome} />
      {current !== null && (
        <ShownActions
          terminal={current.id}
          onFind={() => {
            on.find(current)
          }}
          onRename={() => {
            setEditing(current.id)
          }}
        />
      )}
    </div>
  )
}

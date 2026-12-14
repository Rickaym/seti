import type { TerminalRef } from '@seti/shared'
import { House, Plus, Terminal as TerminalIcon, X } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { ShellWhere } from '@/panels/terminal/useTerminalSocket'

const SUB_TAB =
  'inline-flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground pointer-coarse:h-11 hover:text-foreground aria-selected:bg-accent aria-selected:text-foreground aria-selected:ring-1 aria-selected:ring-border [&_svg]:size-3.5'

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

interface AgentTerminalBarProps {
  agent: string
  mine: readonly TerminalRef[]
  homes: readonly TerminalRef[]
  current: TerminalRef | null
  /** Where the shown shell runs, once it has said so. */
  where: ShellWhere | null
  onPick: (terminal: TerminalRef) => void
  onNew: () => void
  onHome: () => void
  onClose: (terminal: TerminalRef) => void
}

/** The agent's terminals, then the home folder's, as sub-tabs, then one plus that starts either. */
export function AgentTerminalBar({
  agent,
  mine,
  homes,
  current,
  where,
  onPick,
  onNew,
  onHome,
  onClose,
}: AgentTerminalBarProps) {
  const tab = (terminal: TerminalRef, hint: string) => (
    <SubTab
      key={terminal.id}
      terminal={terminal}
      selected={terminal.id === current?.id}
      hint={terminal.id === current?.id ? shownHint(hint, terminal, where) : hint}
      onPick={() => {
        onPick(terminal)
      }}
      onClose={() => {
        onClose(terminal)
      }}
    />
  )
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
      <div role="tablist" aria-label="Terminals" className="flex min-w-0 items-center gap-1 overflow-x-auto p-px">
        {mine.map((terminal) => tab(terminal, `In ${agent}'s folder`))}
        {mine.length > 0 && homes.length > 0 && <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />}
        {homes.map((terminal) => tab(terminal, HOME_HINT))}
      </div>
      <DropdownMenu>
        <Hint text="New terminal">
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="New terminal"
              className="shrink-0 pointer-coarse:size-11"
            >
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
    </div>
  )
}

import type { TerminalRef } from '@seti/shared'
import { House, Plus, Terminal as TerminalIcon, X } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import type { ShellWhere } from '@/panels/terminal/useTerminalSocket'

const SUB_TAB =
  'inline-flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground pointer-coarse:h-11 hover:text-foreground aria-selected:bg-accent aria-selected:text-foreground aria-selected:ring-1 aria-selected:ring-border [&_svg]:size-3.5'

const BAR_BUTTON = 'h-7 shrink-0 gap-1 px-2 text-xs pointer-coarse:h-11'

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
}

function SubTab({ terminal, selected, hint, onPick }: SubTabProps) {
  const home = terminal.task === null
  return (
    <Hint slow text={hint}>
      <button type="button" role="tab" aria-selected={selected} className={SUB_TAB} onClick={onPick}>
        {home ? <House aria-hidden className="text-warning-text" /> : <TerminalIcon aria-hidden />}
        <span className="truncate">{terminal.name}</span>
      </button>
    </Hint>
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

/** The agent's terminals, then the home folder's, as sub-tabs; New, Home and Close beside them. */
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
    />
  )
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-2">
      <div
        role="tablist"
        aria-label="Terminals"
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto p-px"
      >
        {mine.map((terminal) => tab(terminal, `In ${agent}'s folder`))}
        {mine.length > 0 && homes.length > 0 && <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />}
        {homes.map((terminal) => tab(terminal, HOME_HINT))}
      </div>
      <Hint text={`A new shell in ${agent}'s folder`}>
        <Button variant="ghost" size="sm" className={BAR_BUTTON} onClick={onNew}>
          <Plus />
          New
        </Button>
      </Hint>
      <Hint text={HOME_NEW}>
        <Button variant="ghost" size="sm" className={BAR_BUTTON} onClick={onHome}>
          <House className="text-warning-text" />
          Home
        </Button>
      </Hint>
      {current !== null && (
        <Hint text="Close and end the shell">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Close terminal"
            className="shrink-0 pointer-coarse:size-11"
            onClick={() => {
              onClose(current)
            }}
          >
            <X />
          </Button>
        </Hint>
      )}
    </div>
  )
}

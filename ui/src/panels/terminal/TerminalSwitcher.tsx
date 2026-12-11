import type { TerminalRef } from '@seti/shared'
import { Check, ChevronDown, Pencil, Plus, Terminal as TerminalIcon } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { HOME_PLACE } from './terminal-list'
import { openNewTerminal, openTerminalAlone, type KnownTerminal } from './terminal-sources'

/** Lists every terminal to switch to, then a new one and a rename for this one. */
export function TerminalSwitcher({
  current,
  known,
  onRename,
}: {
  current: TerminalRef
  known: readonly KnownTerminal[]
  onRename: () => void
}) {
  return (
    <DropdownMenu modal={false}>
      <Hint text="Switch terminal">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label="Switch terminal" className="min-w-0 shrink gap-1 px-1.5">
            <span className="truncate text-sm font-semibold calm:font-mono">{current.name}</span>
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" className="max-w-[min(24rem,90vw)]">
        {known.map(({ terminal, label }) => (
          <DropdownMenuItem
            key={terminal.id}
            title={terminal.name}
            onSelect={() => {
              openTerminalAlone(terminal.id)
            }}
          >
            {terminal.id === current.id ? <Check /> : <TerminalIcon />}
            <span className="min-w-0 flex-1 truncate">{terminal.name}</span>
            {label !== null && <span className="shrink-0 text-2xs text-muted-foreground">{label}</span>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            openNewTerminal(HOME_PLACE)
          }}
        >
          <Plus />
          New terminal
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRename}>
          <Pencil />
          Rename
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

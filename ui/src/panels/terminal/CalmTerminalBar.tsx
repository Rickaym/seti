import type { TerminalRef } from '@seti/shared'
import { ArrowLeft, ChevronRight, Folder } from 'lucide-react'
import type { ReactNode } from 'react'
import { CalmPageBar } from '@/components/CalmPageBar'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { navigate, TERMINAL_ROUTE } from '@/lib/route'
import { useTerminalOwner } from './terminal-owner'
import type { ShellWhere } from './useTerminalSocket'

const toList = () => {
  navigate('agents', TERMINAL_ROUTE)
}

function Owner({ owner, where }: { owner: string; where: ShellWhere | null }) {
  const machine = where?.sandboxed === true ? 'In the sandbox' : 'On this machine'
  const place = where === null ? owner : `${machine}: ${where.cwd}`
  return (
    <Hint slow text={place}>
      <span className="flex min-w-0 shrink items-center gap-1.5 rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground">
        <Folder aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{owner}</span>
      </span>
    </Hint>
  )
}

interface CalmTerminalBarProps {
  terminal: TerminalRef
  narrow: boolean
  where: ShellWhere | null
  /** The switcher, or the name field while renaming. */
  name: ReactNode
  actions: ReactNode
}

/** A terminal's head in the Calm layout: its place among the terminals, its owner, actions. */
export function CalmTerminalBar({ terminal, narrow, where, name, actions }: CalmTerminalBarProps) {
  const owner = useTerminalOwner(terminal)
  const heading = narrow ? (
    <div className="min-w-0">
      <h1 className="sr-only">{terminal.name}</h1>
      {name}
      <p className="-mt-2 truncate px-1.5 text-[11px] leading-3 text-muted-foreground">{owner}</p>
    </div>
  ) : (
    <>
      <Button variant="ghost" size="sm" className="rounded-lg px-1.5 text-sm text-muted-foreground" onClick={toList}>
        Terminals
      </Button>
      <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <h1 className="sr-only">{terminal.name}</h1>
      {name}
      <Owner owner={owner} where={where} />
    </>
  )
  const back = narrow ? (
    <Button
      variant="ghost"
      size="icon-lg"
      className="-ml-2 size-11 rounded-lg"
      aria-label="Back to terminals"
      onClick={toList}
    >
      <ArrowLeft />
    </Button>
  ) : undefined
  return <CalmPageBar title={terminal.name} heading={heading} back={back} actions={actions} />
}

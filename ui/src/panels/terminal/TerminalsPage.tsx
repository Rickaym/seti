import { ArrowLeft, ChevronRight, Plus, SquareArrowOutUpRight, SquareTerminal, X } from 'lucide-react'
import { useEffect } from 'react'
import { CalmPageBar } from '@/components/CalmPageBar'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useNarrow } from '@/hooks/useMedia'
import { useNow } from '@/hooks/useNow'
import { goBack } from '@/lib/route'
import { ageLabel } from '@/panels/resources/format'
import { runningShells, stopShell } from './shells'
import { adoptEntry, useTerminalEntries, type TerminalEntry as Entry } from './terminal-entries'
import { HOME_PLACE } from './terminal-list'
import { useTerminalOwner } from './terminal-owner'
import { closeTerminal, openNewTerminal, openTerminalAlone, refreshTerminalSources } from './terminal-sources'

const TICK_MS = 30_000

function open(entry: Entry): void {
  adoptEntry(entry)
  openTerminalAlone(entry.terminal.id)
}

function close(entry: Entry): void {
  if (entry.elsewhere) {
    void stopShell(entry.terminal.id)
  } else {
    closeTerminal(entry.terminal.id)
  }
}

/** Whose folder the shell runs in, and how long it has run. */
function useWhoAndAge(entry: Entry): { owner: string; age: string } {
  const owner = useTerminalOwner(entry.terminal)
  const now = useNow(true, TICK_MS)
  const started = entry.status?.started_at
  const age = started === undefined ? 'not running' : ageLabel(Math.max(0, (now - Date.parse(started)) / 1000))
  return { owner, age }
}

const ROW = 'flex min-h-16 items-center gap-3 px-4 py-3 max-md:px-3'

function TerminalEntry({ entry, narrow }: { entry: Entry; narrow: boolean }) {
  const { owner, age } = useWhoAndAge(entry)
  const { name } = entry.terminal
  const body = (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-border bg-code text-muted-foreground">
        <SquareTerminal aria-hidden className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-sm font-semibold">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {owner} <span aria-hidden>&middot;</span> <span className="tabular-nums">{age}</span>
        </span>
      </span>
    </>
  )
  if (narrow) {
    return (
      <li>
        <button
          type="button"
          aria-label={`Open ${name}`}
          className={`${ROW} focus-ring-inset w-full text-left hover:bg-accent`}
          onClick={() => {
            open(entry)
          }}
        >
          {body}
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </li>
    )
  }
  return (
    <li className={ROW}>
      {body}
      <Button
        variant="outline"
        size="sm"
        className="rounded-lg"
        aria-label={`Open ${name}`}
        onClick={() => {
          open(entry)
        }}
      >
        <SquareArrowOutUpRight />
        Open
      </Button>
      <Hint text="Close and end the shell and everything it started">
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-lg text-muted-foreground"
          aria-label={`Close ${name}`}
          onClick={() => {
            close(entry)
          }}
        >
          <X />
        </Button>
      </Hint>
    </li>
  )
}

function NewTerminal({ narrow }: { narrow: boolean }) {
  const start = () => {
    openNewTerminal(HOME_PLACE)
  }
  if (narrow) {
    return (
      <Button variant="ghost" size="icon-lg" className="size-11 rounded-lg" aria-label="New terminal" onClick={start}>
        <Plus />
      </Button>
    )
  }
  return (
    <Button size="sm" className="rounded-lg" onClick={start}>
      <Plus />
      New terminal
    </Button>
  )
}

function Back() {
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      className="-ml-2 size-11 rounded-lg md:hidden"
      aria-label="Back"
      onClick={() => {
        goBack('agents')
      }}
    >
      <ArrowLeft />
    </Button>
  )
}

/** Every terminal, in the home folder or an agent's, with its owner and age, to open or close. */
export function TerminalsPage() {
  const narrow = useNarrow()
  const entries = useTerminalEntries()
  useEffect(() => {
    void refreshTerminalSources()
    runningShells.refresh()
  }, [])
  return (
    <section aria-label="Terminals" className="flex h-full min-h-0 flex-col">
      <CalmPageBar title="Terminals" back={<Back />} actions={<NewTerminal narrow={narrow} />} />
      <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6 max-md:px-3 max-md:py-4">
        <div className="mx-auto flex max-w-190 flex-col gap-4">
          <p className="text-sm text-muted-foreground max-md:hidden">
            Shells you opened, in the home folder or an agent&apos;s folder. Closing one ends its shell and everything
            it started.
          </p>
          {entries.length === 0 ? (
            <p className="py-16 text-center text-sm text-muted-foreground">No terminals are open.</p>
          ) : (
            <ul
              aria-label="Terminals"
              className="divide-y divide-border overflow-hidden rounded-[16px] border border-input bg-card"
            >
              {entries.map((entry) => (
                <TerminalEntry key={entry.terminal.id} entry={entry} narrow={narrow} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}

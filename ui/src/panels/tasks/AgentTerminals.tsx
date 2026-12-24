import type { Task, TerminalRef } from '@seti/shared'
import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { AgentTerminalBar } from '@/panels/tasks/AgentTerminalBar'
import { drawerHome, HOME_TAB, useDrawerHome } from '@/panels/tasks/drawer-home'
import { KeptTerminalView } from '@/panels/terminal/KeptTerminals'
import { keptTerminals, useKeptWhere } from '@/panels/terminal/kept-terminals'
import { runningShells } from '@/panels/terminal/shells'
import { adoptEntry, useTerminalEntries, type TerminalEntry } from '@/panels/terminal/terminal-entries'
import type { TerminalPlace } from '@/panels/terminal/terminal-list'
import { closeTerminal, newTerminal, refreshTerminalSources, renameTerminal } from '@/panels/terminal/terminal-sources'

/** The terminal picked last in each agent's Terminal tab, so coming back to the agent shows it. */
const pickedIn = new Map<string, string>()

interface AgentTerminalsProps {
  /** The agent whose folder's terminals show first; null shows only the home folder's. */
  task: Pick<Task, 'id' | 'title'> | null
  narrow: boolean
  /** Phones put shell controls under the title. Desktop panels use a footer. */
  header?: (bar: ReactNode) => ReactNode
}

/** The terminals running in `taskId`'s folder, or the home folder's for null, from any device. */
const placed = (entries: readonly TerminalEntry[], taskId: string | null) =>
  entries.filter((entry) => entry.terminal.task === taskId)

interface Picks {
  home: string | null
  agent: string | null
}

/** The picked home shell, else the agent's picked one, else this device's newest in its folder. */
function shownTerminal(mine: readonly TerminalEntry[], homes: readonly TerminalEntry[], picks: Picks) {
  return (
    homes.find((entry) => entry.terminal.id === picks.home)?.terminal ??
    mine.find((entry) => entry.terminal.id === picks.agent)?.terminal ??
    mine.filter((entry) => !entry.elsewhere).at(-1)?.terminal ??
    null
  )
}

/**
 * The terminals opened in the agent's folder as sub-tabs, then the home folder's, with the picked
 * one's shell below. A home terminal is the user's, so it stays picked from agent to agent. The
 * tab starts no shell by itself; its plus does.
 */
export function AgentTerminals({ task, narrow, header }: AgentTerminalsProps) {
  const entries = useTerminalEntries()
  const mine = task === null ? [] : placed(entries, task.id)
  const homes = placed(entries, null)
  const homePick = useDrawerHome()
  const key = task?.id ?? ''
  const [picked, setPickedNow] = useState<string | null>(() => pickedIn.get(key) ?? null)
  const setPicked = (id: string) => {
    pickedIn.set(key, id)
    setPickedNow(id)
  }
  const current = shownTerminal(mine, homes, { home: homePick, agent: picked })
  const start = (place: TerminalPlace) => {
    const terminal = newTerminal(place)
    if (terminal === null) {
      return
    }
    drawerHome.set(place.taskId === null ? terminal.id : null)
    setPicked(terminal.id)
  }
  const pick = (terminal: TerminalRef) => {
    const entry = entries.find((e) => e.terminal.id === terminal.id)
    if (entry !== undefined) {
      adoptEntry(entry)
    }
    drawerHome.set(terminal.task === null ? terminal.id : null)
    setPicked(terminal.id)
  }
  useEffect(() => {
    runningShells.refresh()
    void refreshTerminalSources()
  }, [])
  const where = useKeptWhere(current?.id ?? null)
  const bar = (
    <AgentTerminalBar
      agent={task?.title ?? null}
      mine={mine.map((entry) => entry.terminal)}
      homes={homes.map((entry) => entry.terminal)}
      current={current}
      where={where}
      narrow={narrow}
      on={{
        pick,
        newHere: () => {
          if (task !== null) {
            start({ taskId: task.id, name: task.title })
          }
        },
        newHome: () => {
          start(HOME_TAB)
        },
        close: (terminal) => {
          if (terminal.task === null) {
            drawerHome.set(null)
          }
          closeTerminal(terminal.id)
        },
        rename: (terminal, name) => {
          renameTerminal(terminal.id, name)
        },
        find: (terminal) => {
          keptTerminals.find(terminal.id)
        },
        restart: (terminal) => {
          void keptTerminals.restart(terminal.id)
        },
      }}
      inline={header !== undefined}
    />
  )
  const lead = narrow ? bar : undefined
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header === undefined ? bar : header(lead)}
      <div className={cn('relative min-h-0 flex-1', current === null && 'hidden')}>
        {current !== null && (
          <KeptTerminalView key={current.id} tab={{ id: current.id, taskId: current.task }} softKeys={narrow} />
        )}
      </div>
      {current === null && (
        <p className="flex-1 p-4 text-sm text-muted-foreground">No terminal is open. New terminal starts one.</p>
      )}
      {header !== undefined && !narrow && (
        <div
          data-slot="terminal-controls"
          className="flex h-11 shrink-0 items-center border-t border-border bg-card/40 px-2"
        >
          {bar}
        </div>
      )}
    </div>
  )
}

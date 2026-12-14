import type { Task, TerminalRef } from '@seti/shared'
import { useEffect, useEffectEvent, useState } from 'react'
import { cn } from '@/lib/utils'
import { AgentTerminalBar, TerminalPlaceLine } from '@/panels/tasks/AgentTerminalBar'
import { drawerHome, useDrawerHome } from '@/panels/tasks/drawer-home'
import { TerminalView } from '@/panels/terminal/TerminalView'
import { runningShells } from '@/panels/terminal/shells'
import { adoptEntry, useTerminalEntries } from '@/panels/terminal/terminal-entries'
import type { TerminalPlace } from '@/panels/terminal/terminal-list'
import { closeTerminal, newTerminal, refreshTerminalSources, useTerminals } from '@/panels/terminal/terminal-sources'
import { terminalStore } from '@/panels/terminal/terminal-store'
import type { ShellWhere } from '@/panels/terminal/useTerminalSocket'

const HOME_TAB: TerminalPlace = { taskId: null, name: 'Home' }

/** The terminal picked last in each agent's Terminal tab, so coming back to the agent shows it. */
const pickedIn = new Map<string, string>()

interface AgentTerminalsProps {
  task: Pick<Task, 'id' | 'title'>
  /** Bumps each time the Terminal tab is picked; with no terminal yet it starts one. */
  ask: number
  narrow: boolean
}

/** The home folder's terminals, as the Terminals page lists them; a pick adopts another device's. */
function useHomeTerminals() {
  const entries = useTerminalEntries().filter((entry) => entry.terminal.task === null)
  const pick = (terminal: TerminalRef) => {
    const entry = entries.find((e) => e.terminal.id === terminal.id)
    if (entry !== undefined) {
      adoptEntry(entry)
    }
    drawerHome.set(terminal.id)
  }
  return { homes: entries.map((entry) => entry.terminal), pick }
}

/**
 * The terminals opened in the agent's folder as sub-tabs, then the home folder's, with the picked
 * one's shell below. A home terminal is the user's, so it stays picked from agent to agent.
 */
export function AgentTerminals({ task, ask, narrow }: AgentTerminalsProps) {
  const mine = useTerminals()
    .map(({ terminal }) => terminal)
    .filter((terminal) => terminal.task === task.id)
  const { homes, pick: pickHome } = useHomeTerminals()
  const homePick = useDrawerHome()
  const [picked, setPickedNow] = useState<string | null>(() => pickedIn.get(task.id) ?? null)
  const setPicked = (id: string) => {
    pickedIn.set(task.id, id)
    setPickedNow(id)
  }
  const [where, setWhere] = useState<{ id: string; where: ShellWhere } | null>(null)
  const current =
    homes.find((terminal) => terminal.id === homePick) ??
    mine.find((terminal) => terminal.id === picked) ??
    mine.at(-1) ??
    null
  const start = (place: TerminalPlace) => {
    const terminal = newTerminal(place)
    if (terminal === null) {
      return
    }
    drawerHome.set(place.taskId === null ? terminal.id : null)
    setPicked(terminal.id)
  }
  const startWhenNone = useEffectEvent(() => {
    if (current === null) {
      start({ taskId: task.id, name: task.title })
    }
  })
  useEffect(() => {
    if (ask > 0) {
      runningShells.refresh()
      void refreshTerminalSources().then(startWhenNone)
    }
  }, [ask])
  const currentId = current?.id
  useEffect(() => {
    if (currentId !== undefined) {
      terminalStore.touch(currentId)
    }
  }, [currentId])
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AgentTerminalBar
        agent={task.title}
        mine={mine}
        homes={homes}
        current={current}
        onPick={(terminal) => {
          if (terminal.task === null) {
            pickHome(terminal)
          } else {
            drawerHome.set(null)
            setPicked(terminal.id)
          }
        }}
        onNew={() => {
          start({ taskId: task.id, name: task.title })
        }}
        onHome={() => {
          start(HOME_TAB)
        }}
        onClose={(terminal) => {
          if (terminal.task === null) {
            drawerHome.set(null)
          }
          closeTerminal(terminal.id)
        }}
      />
      {current !== null && (
        <TerminalPlaceLine
          terminal={current}
          agent={task.title}
          where={where?.id === current.id ? where.where : null}
        />
      )}
      <div className={cn('relative min-h-0 flex-1', current === null && 'hidden')}>
        {current !== null && (
          <TerminalView
            key={current.id}
            tab={{ id: current.id, taskId: current.task }}
            active
            softKeys={narrow}
            onReady={(shell) => {
              setWhere({ id: current.id, where: shell })
            }}
          />
        )}
      </div>
      {current === null && (
        <p className="p-4 text-sm text-muted-foreground">No terminal is open in this agent's folder.</p>
      )}
    </div>
  )
}

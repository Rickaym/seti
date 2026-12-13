import type { TerminalRef, TerminalStatus } from '@seti/shared'
import { usePolled } from '@/hooks/usePolled'
import { useTasks } from '@/hooks/useTasks'
import { runningShells } from './shells'
import { HOME_PLACE } from './terminal-list'
import { useTerminals } from './terminal-sources'
import { terminalStore } from './terminal-store'

export interface TerminalEntry {
  terminal: TerminalRef
  status: TerminalStatus | null
  /** This browser does not list it, as when another device opened it. */
  elsewhere: boolean
}

/** This browser's terminals and its layouts', then the shells other devices opened. */
export function useTerminalEntries(): TerminalEntry[] {
  const known = useTerminals()
  const statuses = usePolled(runningShells).data ?? []
  const { tasks } = useTasks()
  const byId = new Map(statuses.map((status) => [status.id, status]))
  const listed = known.map(({ terminal }) => ({ terminal, status: byId.get(terminal.id) ?? null, elsewhere: false }))
  const seen = new Set(known.map(({ terminal }) => terminal.id))
  const others = statuses
    .filter((status) => !seen.has(status.id))
    .map((status) => ({
      terminal: {
        id: status.id,
        name: tasks.find((task) => task.id === status.task_id)?.title ?? HOME_PLACE.name,
        task: status.task_id,
      },
      status,
      elsewhere: true,
    }))
  return [...listed, ...others]
}

/** Takes a shell another device opened into this browser's own list, so it shows here. */
export function adoptEntry(entry: TerminalEntry): void {
  if (entry.elsewhere) {
    terminalStore.adopt(entry.terminal)
  }
}

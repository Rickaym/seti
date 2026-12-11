import type { TerminalRef } from '@seti/shared'
import { useTasks } from '@/hooks/useTasks'

/** Whose folder the shell runs in: an agent's by its title, or the home folder. */
export function useTerminalOwner(terminal: TerminalRef): string {
  const { tasks } = useTasks()
  if (terminal.task === null) {
    return 'Home folder'
  }
  return tasks.find((task) => task.id === terminal.task)?.title ?? 'An agent'
}

import { runningSubtasks, type SubtaskBrief } from '@seti/shared'
import { useSyncExternalStore } from 'react'

/** How many subtasks run in the open task, as its stream reported, fresher than the task list. */
export interface LiveSubtasks {
  taskId: string
  running: number
}

let live: LiveSubtasks | null = null
const listeners = new Set<() => void>()

/** Keeps the open agent's running subtask count; the agent list renders only when it changes. */
export function reportSubtasks(taskId: string, subtasks: readonly SubtaskBrief[]): void {
  const running = runningSubtasks(subtasks)
  if (live?.taskId === taskId && live.running === running) {
    return
  }
  live = { taskId, running }
  for (const listener of listeners) {
    listener()
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useLiveSubtasks = (): LiveSubtasks | null => useSyncExternalStore(subscribe, () => live)

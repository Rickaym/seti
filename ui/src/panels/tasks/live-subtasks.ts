import type { SubtaskBrief } from '@seti/shared'
import { useSyncExternalStore } from 'react'

/** Subtasks the open task's stream reported, fresher than the polled task list. */
export interface LiveSubtasks {
  taskId: string
  subtasks: readonly SubtaskBrief[]
}

let live: LiveSubtasks | null = null
const listeners = new Set<() => void>()

/** Keeps what the open agent's stream says of its subtasks, for its row in the agent list. */
export function reportSubtasks(taskId: string, subtasks: readonly SubtaskBrief[]): void {
  live = { taskId, subtasks }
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

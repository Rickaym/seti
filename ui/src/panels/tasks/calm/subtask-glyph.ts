import type { SubtaskStatus, TaskDisplayStatus } from '@seti/shared'

/** A subagent's state as the shape an agent in the same state shows. */
export const SUBTASK_GLYPH: Record<SubtaskStatus, TaskDisplayStatus> = {
  running: 'running',
  completed: 'complete',
  failed: 'error',
  stopped: 'stopped',
  unknown: 'idle',
}

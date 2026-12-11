import type { SubtaskStatus } from '@seti/shared'
import type { GlyphState } from '@/components/glyph-name'

/** A subagent's state as the shape an agent in the same state shows. */
export const SUBTASK_GLYPH: Record<SubtaskStatus, GlyphState> = {
  running: 'running',
  completed: 'complete',
  failed: 'error',
  stopped: 'stopped',
  unknown: 'idle',
}

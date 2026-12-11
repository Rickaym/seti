import type { TaskDisplayStatus } from '@seti/shared'
import { statusLabel } from '@/panels/tasks/status-label'

/** Every state Seti marks with a shape: an agent's display status, or archived. */
export type GlyphState = TaskDisplayStatus | 'archived'

/** What a shape says, as its accessible name: the words the status reads in everywhere else. */
export const glyphName = (state: GlyphState): string => (state === 'archived' ? state : statusLabel(state))

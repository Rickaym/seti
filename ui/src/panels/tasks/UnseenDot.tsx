import type { TaskStatus } from '@seti/shared'
import { Hint } from '@/components/Hint'
import { UNSEEN_HINT } from './status-label'

/** Marks an agent whose last turn ended after the user last looked at it. */
export function UnseenDot() {
  return (
    <Hint text={UNSEEN_HINT}>
      <span role="img" aria-label="unseen" className="size-1.5 shrink-0 rounded-full bg-primary calm:bg-running" />
    </Hint>
  )
}

/** The header's dot, hidden while a turn runs even before the list catches up. */
export function HeaderUnseenDot({ unseen, status }: { unseen: boolean; status: TaskStatus }) {
  return unseen && status !== 'running' ? <UnseenDot /> : null
}

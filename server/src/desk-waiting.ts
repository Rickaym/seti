import { audit } from './audit.js'
import { now } from './db.js'
import { deskSubmissions } from './store/desk-submissions.js'

const REASONS = {
  desk_off: 'the desk was turned off',
  expired: 'they waited longer than a day',
} as const

/**
 * Ends an agent's waiting submissions unanswered, all of them when its desk goes off or those
 * older than `before`, so none runs later under a desk the owner changed; audited when any.
 */
export async function closeWaiting(
  task: { id: string; title: string },
  reason: keyof typeof REASONS,
  before?: string,
): Promise<void> {
  const ids = await deskSubmissions.closeWaiting(task.id, now(), before)
  if (ids.length === 0) {
    return
  }
  await audit.record({
    actor: 'system',
    kind: 'task.desk_unanswered',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Ended ${String(ids.length)} waiting desk submissions of task "${task.title}": ${REASONS[reason]}`,
    detail: { title: task.title, reason, submissions: ids.join(', ') },
  })
}

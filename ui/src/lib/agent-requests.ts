import { noteTaskId, type PendingRequests, type Question } from '@seti/shared'

/**
 * One agent's pending requests of every kind, whatever raised them and whatever workspace is
 * open: the agent's own chat and drawer show them all, so no workspace scope applies here.
 */
export function agentRequests(pending: PendingRequests, taskId: string): PendingRequests {
  return {
    questions: pending.questions.filter((question) => question.task_id === taskId),
    access: pending.access.filter((request) => request.task_id === taskId),
    permissions: pending.permissions.filter((request) => request.task_id === taskId),
    notes: pending.notes.filter((note) => noteTaskId(note) === taskId),
    shares: pending.shares.filter((share) => share.task_id === taskId),
  }
}

/** Open questions by the call that asked them, oldest call first and in their asked order. */
export function questionCalls(questions: readonly Question[]): Question[][] {
  const calls = new Map<string, Question[]>()
  for (const question of questions) {
    calls.set(question.group_id, [...(calls.get(question.group_id) ?? []), question])
  }
  return [...calls.values()]
    .map((call) => call.toSorted((a, b) => a.position - b.position))
    .sort((a, b) => (a[0]?.created_at ?? '').localeCompare(b[0]?.created_at ?? ''))
}

import {
  COMMIT_ID,
  type AnswerPermissionInput,
  type AnswerQuestionsResult,
  type PermissionRequest,
  type QuestionAnswerItem,
} from '@seti/shared'
import { apiPost } from '@/api'
import { refreshRequests } from '@/hooks/useRequests'
import { refreshTasks } from '@/hooks/useTasks'

/**
 * Answers a tool call or plan the agent waits on; the card and the notification both send it. An
 * allow of a merge names the head commit the card showed, so Seti refuses it once that moved.
 */
export async function answerPermission(
  request: Pick<PermissionRequest, 'id' | 'task_id' | 'plain'>,
  body: AnswerPermissionInput,
): Promise<void> {
  const head = request.plain?.actions.find((action) => COMMIT_ID.test(action.hint ?? ''))?.hint
  const sent = body.decision === 'deny' || head === undefined ? body : { ...body, head }
  await apiPost(`/tasks/${request.task_id}/permission-requests/${request.id}`, sent)
  refreshTasks()
  refreshRequests()
}

/** Sends answers and dismissals of questions; the cards and the notification both send them. */
export async function answerQuestions(items: QuestionAnswerItem[]): Promise<AnswerQuestionsResult> {
  const result = await apiPost<AnswerQuestionsResult>('/questions/answers', { items })
  refreshRequests()
  return result
}

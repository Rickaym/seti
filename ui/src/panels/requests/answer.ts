import type { AnswerPermissionInput, AnswerQuestionsResult, PermissionRequest, QuestionAnswerItem } from '@seti/shared'
import { apiPost } from '@/api'
import { refreshRequests } from '@/hooks/useRequests'
import { refreshTasks } from '@/hooks/useTasks'

/** Answers a tool call or plan the agent waits on; the card and the notification both send it. */
export async function answerPermission(
  request: Pick<PermissionRequest, 'id' | 'task_id'>,
  body: AnswerPermissionInput,
): Promise<void> {
  await apiPost(`/tasks/${request.task_id}/permission-requests/${request.id}`, body)
  refreshTasks()
  refreshRequests()
}

/** Sends answers and dismissals of questions; the cards and the notification both send them. */
export async function answerQuestions(items: QuestionAnswerItem[]): Promise<AnswerQuestionsResult> {
  const result = await apiPost<AnswerQuestionsResult>('/questions/answers', { items })
  refreshRequests()
  return result
}

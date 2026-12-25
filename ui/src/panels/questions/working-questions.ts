import type { TaskDisplayStatus } from '@seti/shared'
import { useAgentQuestionCount } from '@/hooks/useRequests'

/** What the quiet question mark says of an agent that works on while its questions wait. */
export const workingQuestionsText = (count: number) =>
  `${String(count)} open ${count === 1 ? 'question' : 'questions'}; still working`

/** How many questions a working agent has open; none once it stops, as Needs you covers that. */
export function useWorkingQuestions(taskId: string, status: TaskDisplayStatus): number {
  const count = useAgentQuestionCount(taskId)
  return status === 'running' ? count : 0
}

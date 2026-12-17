import type { DeskSubmissionAccepted, DeskSubmissionInput } from '@seti/shared'
import { apiPost, errorText } from '@/api'
import { toast } from '@/lib/toast'

/** Sends to the agent's desk; true once Seti took it, after a failure toast that stays otherwise. */
export async function sendToDesk(taskId: string, input: DeskSubmissionInput): Promise<boolean> {
  try {
    const sent = await apiPost<DeskSubmissionAccepted>(`/tasks/${taskId}/desk/submissions`, input)
    if (sent.ahead > 0) {
      toast.success(sent.ahead === 1 ? 'Sent; one is ahead of yours' : `Sent; ${String(sent.ahead)} are ahead of yours`)
    }
    return true
  } catch (e) {
    toast.error(errorText(e))
    return false
  }
}

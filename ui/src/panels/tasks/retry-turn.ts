import { apiPost } from '@/api'

/** Sends the agent's failed or interrupted turn again; its card and its notification both use it. */
export async function retryTurn(taskId: string): Promise<void> {
  await apiPost(`/tasks/${taskId}/retry`)
}

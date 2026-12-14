import { plainThread, type PermissionRequest, type Task } from '@seti/shared'
import { appendMessage } from './runner.js'
import { inLane } from './task-lane.js'

/**
 * Notes in the agent's transcript that the user edited a call before they answered it, by field
 * name only, so the transcript shows the call did not run, or was refused, as the agent wrote it.
 * The mark keeps the call's id where the runtime gave one, so the call's row can show what ran.
 */
export async function noteEdit(task: Task, request: PermissionRequest): Promise<void> {
  if (request.edited.length === 0 || task.archived_at !== null) {
    return
  }
  const fields = request.edited.join(', ')
  const denied = request.state === 'denied'
  const tool = `${request.tool_name}${plainThread(request.plain)}`
  const error = denied ? `Edited ${fields} of ${tool}, then denied it` : `Edited ${fields} of ${tool} before it ran`
  const call = request.call_id === null ? {} : { call: request.call_id }
  const payload = { error, edited: { fields: [...request.edited], denied, tool: request.tool_name, ...call } }
  await inLane(task.id, async () => appendMessage(task.id, { kind: 'seti', payload }))
}

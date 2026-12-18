import { describeChange, hostEntry, type ChangeRequest, type Task } from '@seti/shared'
import { audit } from './audit.js'
import { closeRequest } from './change-request-notes.js'
import { alreadyHas } from './change-requests.js'
import { tasks } from './db.js'
import { keyAsk } from './key-requests.js'
import { allowedFor, changeRequests } from './store/change-requests.js'

/** Whether a claimed change is in effect now; null where Seti cannot tell, as for a command. */
async function inEffect(task: Task, request: ChangeRequest, entry: string | null): Promise<boolean | null> {
  const { change } = request
  try {
    switch (change.kind) {
      case 'allow_host':
        return (await allowedFor(task.id)).includes(entry ?? hostEntry(change))
      case 'api_key':
        return 'already' in (await keyAsk(task, change))
      case 'command':
        return null
      case 'mcp_server':
      case 'shared_tool':
      case 'desk':
        return (await alreadyHas(task, change)) !== null
    }
  } catch {
    return false
  }
}

const OUTCOMES = {
  allowed: 'the change was in place, so it is recorded allowed',
  pending: 'the change was not in place, so the request waits for an answer again',
  expired: 'Seti cannot tell whether the command ran, so the request expired and the agent may ask again',
} as const

/** Settles one request an allow claimed before Seti stopped, by whether its change took effect. */
async function recoverOne(request: ChangeRequest, entry: string | null): Promise<void> {
  const task = await tasks.get(request.task_id)
  if (task === undefined) {
    return
  }
  const effect = await inEffect(task, request, entry)
  let outcome: keyof typeof OUTCOMES = 'pending'
  if (effect === true) {
    const settled = await changeRequests.finish(request.id)
    if (settled !== undefined) {
      outcome = 'allowed'
      await closeRequest({ ...settled, existing: request.existing }, 'allowed', false, entry)
    }
  } else {
    await changeRequests.release(request.id)
    const expired = effect === null ? await changeRequests.settle(request.id, 'expired') : undefined
    if (expired !== undefined) {
      outcome = 'expired'
      await closeRequest(expired, 'expired')
    }
  }
  const what = describeChange(request.change, request.existing)
  await audit.record({
    actor: 'system',
    kind: 'task.change_recovered',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Seti restarted while it applied ${what} for task "${task.title}"; ${OUTCOMES[outcome]}`,
    detail: { title: task.title, request_id: request.id, kind: request.change.kind, outcome },
  })
}

/** At start, settles every request an allow claimed and Seti stopped before it was settled. */
export async function recoverApplyingChanges(): Promise<void> {
  for (const { request, entry } of await changeRequests.applying()) {
    await recoverOne(request, entry)
  }
}

import {
  DOCKER_NEEDS_OWN_NETWORK,
  OPEN_REASON_LABELS,
  type OpenReason,
  type Task,
  type updateTaskInput,
} from '@seti/shared'
import type { z } from 'zod'
import { audit } from './audit.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { refuseUndeclared } from './runtime-features.js'
import { runsUnsandboxed } from './runtimes/capabilities.js'
import { credentialFindings } from './scrub.js'
import { noteSetting } from './setting-notes.js'
import { setHostNetwork } from './store/task-network.js'

/** What the user turns Host network to: on with a reason, and a note for Other, or off. */
type HostNetworkChange = { on: true; reason: OpenReason; note: string | null } | { on: false }

/** The change an update asks for; its schema already holds a reason to `host_network: true`. */
export function hostNetworkChange(input: z.output<typeof updateTaskInput>): HostNetworkChange {
  if (input.host_network !== true || input.open_reason === undefined) {
    return { on: false }
  }
  return { on: true, reason: input.open_reason, note: input.open_note ?? null }
}

const NOTE_SECRET = 'That note looks like a secret or credential; say why in plain words, without the value'

function refuseOn(task: Task, change: HostNetworkChange & { on: true }): void {
  refuseUndeclared(task, runsUnsandboxed(task.runtime), 'Host network')
  if (!task.sandbox) {
    throw new HttpError(409, 'Host network applies to the sandbox; this agent runs outside it')
  }
  if (task.docker) {
    throw new HttpError(409, `${DOCKER_NEEDS_OWN_NETWORK}: turn Docker off first`)
  }
  if (change.note !== null && credentialFindings(change.note).length > 0) {
    throw new HttpError(422, NOTE_SECRET)
  }
}

/**
 * Turns the open sandbox on or off for the agent from its next turn; only the user, and on only
 * with a reason. Its sandbox then shares this machine's network; its files and keys stay hidden.
 */
export async function setTaskHostNetwork(task: Task, change: HostNetworkChange): Promise<void> {
  refuseDelegates("change an agent's Host network")
  if (change.on) {
    refuseOn(task, change)
  }
  const unchanged = change.on
    ? task.host_network && task.open_reason === change.reason && task.open_note === change.note
    : !task.host_network
  if (unchanged) {
    return
  }
  await setHostNetwork(task.id, change.on ? { reason: change.reason, note: change.note } : null)
  await audit.record({
    actor: 'user',
    kind: 'task.access_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: change.on
      ? `Turned Host network on for task "${task.title}": ${OPEN_REASON_LABELS[change.reason]}`
      : `Turned Host network off for task "${task.title}"`,
    detail: change.on
      ? { title: task.title, host_network: true, open_reason: change.reason, open_note: change.note }
      : { title: task.title, host_network: false },
  })
  await noteSetting(
    task.id,
    'sandbox',
    change.on
      ? `Host network on from the next turn: ${OPEN_REASON_LABELS[change.reason]}`
      : 'Host network off from the next turn: the sandbox has its own network again',
  )
}

import {
  CLOUD_IDENTITY_ASK,
  DOCKER_NEEDS_OWN_NETWORK,
  OPEN_REASON_LABELS,
  type OpenReason,
  type Task,
  type updateTaskInput,
} from '@seti/shared'
import type { z } from 'zod'
import { audit } from './audit.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { endSession, isRunning } from './runner.js'
import { refuseUndeclared } from './runtime-features.js'
import { runsUnsandboxed } from './runtimes/capabilities.js'
import { hostNetworkUnavailable } from './sandbox-landlock.js'
import { credentialFindings } from './scrub.js'
import { noteSetting } from './setting-notes.js'
import { setHostNetwork } from './store/task-network.js'
import { metadataAnswers } from './tcp-answers.js'
import { endAgentTerminals } from './terminal.js'

/** What the user turns Host network to: on with a reason, a note for Other and their word, or off. */
type HostNetworkChange =
  { on: true; reason: OpenReason; note: string | null; cloudOk: boolean } | { on: false; why?: 'sandbox_off' }

/** The change an update asks for; its schema already holds a reason to `host_network: true`. */
export function hostNetworkChange(input: z.output<typeof updateTaskInput>): HostNetworkChange {
  if (input.host_network !== true) {
    return { on: false }
  }
  if (input.open_reason === undefined) {
    throw new HttpError(400, 'Say why the agent needs Host network')
  }
  const cloudOk = input.cloud_identity_ok === true
  return { on: true, reason: input.open_reason, note: input.open_note ?? null, cloudOk }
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

/** Agents whose open sandbox a running turn still holds after Host network went off. */
const endAfterTurn = new Set<string>()

/**
 * Ends what still runs in the agent's old sandbox: its terminals now, and its session with its
 * background work now, or as the running turn ends.
 */
async function endOldSandbox(task: Task): Promise<void> {
  endAgentTerminals(task.id, 'settings')
  if (isRunning(task.id)) {
    endAfterTurn.add(task.id)
    return
  }
  await endSession(task.id)
}

/** At a turn's end, ends the open sandbox it held if Host network went off while it ran. */
export async function endOpenSandboxAfterTurn(taskId: string): Promise<void> {
  if (!endAfterTurn.delete(taskId)) {
    return
  }
  const task = await tasks.get(taskId)
  if (task !== undefined && !task.host_network && !isRunning(taskId)) {
    await endSession(taskId)
  }
}

const OFF_NOTES = {
  user: 'Host network off: the sandbox has its own network again',
  sandbox_off: 'Host network off, since the sandbox went off',
} as const

async function record(task: Task, change: HostNetworkChange, cloud: boolean): Promise<void> {
  const label = change.on ? OPEN_REASON_LABELS[change.reason] : null
  await audit.record({
    actor: 'user',
    kind: 'task.access_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: change.on
      ? `Turned Host network on for task "${task.title}": ${label ?? ''}`
      : `Turned Host network off for task "${task.title}"`,
    detail: change.on
      ? { title: task.title, host_network: true, open_reason: change.reason, open_note: change.note, cloud }
      : { title: task.title, host_network: false },
  })
  const off = change.on ? null : OFF_NOTES[change.why ?? 'user']
  await noteSetting(task.id, 'sandbox', off ?? `Host network on from the next turn: ${label ?? ''}`)
}

/**
 * Turns the open sandbox on or off for the agent; only the user, and on only with a reason and,
 * where this machine answers on its cloud metadata address, the user's word that the agent may
 * use that identity. On applies from the next turn; off ends the open sandbox now, or as the
 * running turn ends.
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
  const missing = change.on ? await hostNetworkUnavailable() : null
  if (missing !== null) {
    throw new HttpError(409, missing)
  }
  const cloud = change.on && (await metadataAnswers())
  if (change.on && cloud && !change.cloudOk) {
    throw new HttpError(428, CLOUD_IDENTITY_ASK)
  }
  await setHostNetwork(task.id, change.on ? { reason: change.reason, note: change.note } : null)
  await record(task, change, cloud)
  if (!change.on) {
    await endOldSandbox(task)
  }
}

/** Turns Host network off for every agent, as the sandbox goes off on this install. */
export async function dropHostNetworks(): Promise<void> {
  for (const task of (await tasks.listAll()).filter((each) => each.host_network)) {
    await setTaskHostNetwork(task, { on: false, why: 'sandbox_off' })
  }
}

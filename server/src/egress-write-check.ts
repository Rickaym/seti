import { randomUUID } from 'node:crypto'
import type { AuditKind, EgressWrite, EgressWriteAnswer, SetiInput, Task } from '@seti/shared'
import { audit } from './audit.js'
import { permissionModeOf } from './bypass-mode.js'
import { tasks } from './db.js'
import { grantOnce, ONCE_MS, takeGrant, writeKey } from './egress-grants.js'
import { heldAnswer, writeHeadline, writePlain } from './egress-write-words.js'
import { allowedOwners, ownOwners } from './outward-push.js'
import { askAboutEgressWrite } from './permission-requests.js'

const ALLOW: EgressWriteAnswer = { allow: true }

const REASON = 'A process this agent started sent this to GitHub, not one of its own commands'

/**
 * Whether a standing choice of the user's lets the write through: a `PushTo` rule naming its
 * owner, or Bypass for a repository inside the user's own organisations. Outside them it asks.
 */
async function standing(task: Task, write: EgressWrite): Promise<boolean> {
  const owner = write.repo?.split('/')[0]?.toLowerCase()
  if (owner === undefined) {
    return false
  }
  if ((await allowedOwners(task.id)).has(owner)) {
    return true
  }
  return (await permissionModeOf(task)) === 'bypassPermissions' && (await ownOwners(task)).has(owner)
}

/** The write as the audit records it: where it went and what it was, never a header or body. */
const detailOf = (task: Task, write: EgressWrite) => ({
  title: task.title,
  host: write.host,
  repo: write.repo,
  kind: write.kind,
  method: write.method,
  path: write.path,
  refs: write.refs,
})

async function auditWrite(task: Task, write: EgressWrite, kind: AuditKind, verb: string): Promise<void> {
  await audit.record({
    actor: 'system',
    kind,
    subject_type: 'task',
    subject_id: task.id,
    summary: `${verb} for task "${task.title}": ${writeHeadline(write)}`,
    detail: detailOf(task, write),
  })
}

/** Hands the agent an update and wakes it; set where the app starts, which keeps imports acyclic. */
type Teller = (taskId: string, input: SetiInput) => Promise<void>

let teller: Teller | null = null

/** Sets how the agent hears the user's answer to a held write. */
export function tellEgressAnswersWith(given: Teller): void {
  teller = given
}

/** Tells the agent how the user answered, which starts a turn when it is idle. */
async function tell(
  task: Task,
  requestId: string,
  outcome: { kind: 'allowed' | 'denied'; body: string },
  write: EgressWrite,
) {
  const headline = writeHeadline(write)
  const input: SetiInput = {
    source: 'seti',
    kind: outcome.kind,
    request_id: requestId,
    subject: headline,
    title: outcome.kind === 'allowed' ? `The user allowed: ${headline}` : `The user denied: ${headline}`,
    body: outcome.body,
    url: null,
  }
  await teller?.(task.id, input)
}

const ALLOWED_BODY = `Seti lets it through once in the next ${String(ONCE_MS / 60_000)} minutes; run it again now.`

/** Asks the user about a held write and tells the agent the answer; Allow lets it through once. */
async function askUser(task: Task, write: EgressWrite): Promise<void> {
  await auditWrite(task, write, 'task.egress_write_held', 'Held a write from a process of the agent')
  let requestId: string = randomUUID()
  const input = { request: `${write.method} ${write.host}${write.path}`, repository: write.repo, refs: write.refs }
  const asked = { tool: 'GitHub', input, reason: REASON, plain: writePlain(write) }
  const opened = (id: string) => {
    requestId = id
  }
  const answer = await askAboutEgressWrite(task.id, { ...asked, opened }, [])
  if (answer.behavior === 'allow') {
    grantOnce(task.id, write)
    await tell(task, requestId, { kind: 'allowed', body: ALLOWED_BODY }, write)
  } else if (answer.interrupt !== true) {
    await tell(task, requestId, { kind: 'denied', body: answer.message }, write)
  }
}

/** Held writes waiting for the user, by agent and write, so a retry asks nothing new. */
const waiting = new Set<string>()

function hold(task: Task, write: EgressWrite): void {
  const key = `${task.id} ${writeKey(write)}`
  if (waiting.has(key)) {
    return
  }
  waiting.add(key)
  // Not inBackground: the ask may wait hours for the user, and shutdown must not wait on it.
  void askUser(task, write)
    .catch((e: unknown) => {
      process.stderr.write(`egress write: task ${task.id}: ${e instanceof Error ? e.message : String(e)}\n`)
    })
    .finally(() => waiting.delete(key))
}

/**
 * Decides a credentialed GitHub write an agent's proxy read. It goes through on a grant (an
 * open call of the agent's that names it, the user's Allow once) or a standing choice; anything
 * else is refused at once, and the user is asked in the background.
 */
export async function decideEgressWrite(taskId: string, write: EgressWrite): Promise<EgressWriteAnswer> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return { ...heldAnswer(write), body: 'Seti sandbox proxy: this agent no longer exists in Seti.' }
  }
  const granted = takeGrant(taskId, write)
  if (granted === 'once') {
    await auditWrite(task, write, 'task.egress_write_allowed', "Let a write through on the user's Allow once")
  }
  if (granted !== null || (await standing(task, write))) {
    return ALLOW
  }
  hold(task, write)
  return heldAnswer(write)
}

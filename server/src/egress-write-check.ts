import { EGRESS_HOLD_MINUTES, type EgressWrite, type EgressWriteAnswer, type Task } from '@seti/shared'
import { audit } from './audit.js'
import { permissionModeOf } from './bypass-mode.js'
import { tasks } from './db.js'
import { defaultBranches, pullOfNode } from './egress-github-facts.js'
import { coveringCall, type HeldWrite } from './egress-grants.js'
import { deniedAnswer, unansweredAnswer, writeHeadline, writePlain } from './egress-write-words.js'
import { allowedOwners, ownOwners } from './outward-push.js'
import { askAboutEgressWrite } from './permission-requests.js'
import { permissionRequests, timeoutSettings } from './store/permissions.js'
import { currentToolCall, openCommand } from './tool-calls.js'

const ALLOW: EgressWriteAnswer = { allow: true }

/** Why the proxy asks about a write: a merge, a push to the default branch, or outside the user. */
type Why = 'merge' | 'default' | 'outside'

/** A held write as Seti reads it: why it asks, the repository and the pull request it merges. */
interface Read {
  why: Why
  held: HeldWrite
  pull: { repo: string; number: number } | null
}

const REASONS: Readonly<Record<Why, string>> = {
  merge: 'Merges ask',
  default: "Pushes to a repository's default branch ask",
  outside: 'Writes outside your organisations ask',
}

async function pullOf(write: EgressWrite): Promise<Read['pull']> {
  const merge = write.merge
  if (merge === null) {
    return null
  }
  if (merge.number !== null && write.repo !== null) {
    return { repo: write.repo, number: merge.number }
  }
  return merge.node === null ? null : pullOfNode(merge.node)
}

/** Whether a push updates the repository's default branch, which merges by another route. */
async function toDefault(write: EgressWrite, repo: string | null): Promise<boolean> {
  const branches = write.refs.filter((ref) => !ref.startsWith('tag ') && !ref.startsWith('delete '))
  if (write.kind !== 'push' || repo === null || branches.length === 0) {
    return false
  }
  const defaults = await defaultBranches(repo)
  return branches.some((branch) => defaults.includes(branch))
}

/** Why Seti asks about the write, or null for an ordinary write inside the user's organisations. */
async function readWrite(task: Task, write: EgressWrite): Promise<Read | null> {
  const pull = write.merge === null ? null : await pullOf(write)
  const repo = pull?.repo ?? write.repo
  const owner = repo?.split('/')[0]?.toLowerCase()
  const outside = owner !== undefined && !(await ownOwners(task)).has(owner)
  const kind = write.merge === null ? write.kind : 'merge'
  if (outside) {
    return { why: 'outside', held: { kind, repo }, pull }
  }
  if (write.merge !== null) {
    return { why: 'merge', held: { kind, repo }, pull }
  }
  return (await toDefault(write, repo)) ? { why: 'default', held: { kind, repo }, pull } : null
}

/**
 * Whether a choice of the user's lets the write through: the user's rule or answer for the call
 * of the agent's that names it (any call that names a write outside, which the push check asked
 * about), a `PushTo` rule for the owner, or Bypass inside the user's organisations.
 */
async function letThrough(task: Task, { why, held }: Read): Promise<boolean> {
  if (coveringCall(task.id, held, why !== 'outside') !== null) {
    return true
  }
  const owner = held.repo?.split('/')[0]?.toLowerCase()
  if (why === 'outside') {
    return owner !== undefined && (await allowedOwners(task.id)).has(owner)
  }
  return (await permissionModeOf(task)) === 'bypassPermissions'
}

const quoted = (command: string) => {
  const shown = command.length > 60 ? `${command.slice(0, 57)}...` : command
  return `\`${shown}\``
}

/** Which process sent the write: the agent's own command that names it, or what it started. */
function senderOf(task: Task, held: HeldWrite): string {
  const own = coveringCall(task.id, held, false)
  const command = own === null ? null : openCommand(task.id, own)
  if (command !== null) {
    return `From ${task.title}'s own ${quoted(command)}`
  }
  const running = currentToolCall(task.id, true)?.command ?? null
  return running === null
    ? `From a process ${task.title} started`
    : `From a process ${task.title}'s ${quoted(running)} started`
}

/** The merge as the agent's own `gh pr merge` would read, for the words PERM-19 gives a merge. */
function mergeCommand(write: EgressWrite, pull: NonNullable<Read['pull']>): string {
  const method = write.merge?.method ?? 'merge'
  return `gh pr merge ${String(pull.number)} -R ${pull.repo} --${method}${write.merge?.auto === true ? ' --auto' : ''}`
}

async function auditHeld(task: Task, write: EgressWrite, read: Read, allowed: boolean): Promise<void> {
  await audit.record({
    actor: 'system',
    kind: allowed ? 'task.egress_write_allowed' : 'task.egress_write_held',
    subject_type: 'task',
    subject_id: task.id,
    summary: `${allowed ? "Let through on the user's Allow" : 'Held'} for task "${task.title}": ${writeHeadline(write)}`,
    detail: {
      title: task.title,
      host: write.host,
      repo: read.held.repo,
      kind: read.held.kind,
      why: read.why,
      method: write.method,
      path: write.path,
      refs: write.refs,
      mutations: write.mutations,
    },
  })
}

/** A write outside asks for care as the push check's does; a write Seti cannot word, as a write. */
function cautionOf(read: Read): 'outward' | 'write' | undefined {
  if (read.why === 'outside') {
    return 'outward'
  }
  return read.pull === null ? 'write' : undefined
}

/** Asks the user and waits for the answer, while the proxy holds the request open. */
async function askUser(task: Task, write: EgressWrite, read: Read): Promise<EgressWriteAnswer> {
  await auditHeld(task, write, read, false)
  const from = senderOf(task, read.held)
  const pull = read.pull
  const words = pull === null ? { plain: writePlain(write, from) } : { shell: { command: mergeCommand(write, pull) } }
  const caution = cautionOf(read)
  const install = (await timeoutSettings.get()).request_timeout_minutes
  const ids: string[] = []
  const result = await askAboutEgressWrite(
    task.id,
    {
      tool: 'GitHub',
      input: { request: `${write.method} ${write.host}${write.path}`, repository: read.held.repo, refs: write.refs },
      reason: `${REASONS[read.why]}. ${from}`,
      ...words,
      ...(caution === undefined ? {} : { caution }),
      timeoutMinutes: Math.min(install, EGRESS_HOLD_MINUTES),
      opened: (id) => {
        ids.push(id)
      },
    },
    [],
  )
  if (result.behavior === 'allow') {
    await auditHeld(task, write, read, true)
    return ALLOW
  }
  const [id] = ids
  const timedOut = id !== undefined && (await permissionRequests.get(id))?.timed_out === true
  return timedOut ? unansweredAnswer(write) : deniedAnswer(write, result.message)
}

/** Writes waiting for the user, by agent and write, so a retry waits on the same answer. */
const holding = new Map<string, Promise<EgressWriteAnswer>>()

async function holdOpen(task: Task, write: EgressWrite, read: Read): Promise<EgressWriteAnswer> {
  const key = [task.id, write.method, write.path, ...write.refs, write.merge?.node ?? ''].join(' ')
  const waiting = holding.get(key)
  if (waiting !== undefined) {
    return waiting
  }
  const asked = askUser(task, write, read).finally(() => holding.delete(key))
  holding.set(key, asked)
  return asked
}

/**
 * Decides a credentialed GitHub write an agent's proxy read, whichever process sent it. Ordinary
 * writes inside the user's organisations pass; a merge, a push to the default branch and a write
 * outside them ask unless a choice of the user's covers them. An ask holds the write open until
 * the user answers or the request times out.
 */
export async function decideEgressWrite(taskId: string, write: EgressWrite): Promise<EgressWriteAnswer> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return deniedAnswer(write, 'This agent no longer exists in Seti.')
  }
  const read = await readWrite(task, write)
  if (read === null || (await letThrough(task, read))) {
    return ALLOW
  }
  return holdOpen(task, write, read)
}

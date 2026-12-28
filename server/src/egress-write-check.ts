import {
  COMMIT_ID,
  EGRESS_HOLD_MINUTES,
  GITHUB_KINDS,
  githubRuleText,
  type EgressWrite,
  type EgressWriteAnswer,
  type RequestPlain,
  type Task,
} from '@seti/shared'
import { audit } from './audit.js'
import { permissionModeOf } from './bypass-mode.js'
import { tasks } from './db.js'
import { dangerHeadline, dangerPlain } from './egress-danger-words.js'
import { mergeBlocked } from './egress-github-facts.js'
import { coveringCall, type HeldWrite } from './egress-grants.js'
import { githubVerdict } from './egress-rules-check.js'
import { byRepoName, readWrite, type Read, type Why } from './egress-write-read.js'
import { deniedAnswer, unansweredAnswer, writeHeadline, writePlain } from './egress-write-words.js'
import { allowedOwners } from './outward-push.js'
import { askAboutEgressWrite } from './permission-requests.js'
import { shellQuoted } from './policy/command-argv.js'
import { countRuleHits } from './rule-hits.js'
import { permissionRequests, timeoutSettings } from './store/permissions.js'
import { currentToolCall, openCommand } from './tool-calls.js'

const ALLOW: EgressWriteAnswer = { allow: true }

const REASONS: Readonly<Record<Why, string>> = {
  danger: 'Destructive changes ask, in Bypass too',
  merge: 'Merges ask unless your rule allows them',
  outside: 'Writes outside your organisations ask',
  write: 'GitHub writes ask until a rule of yours allows them',
}

/**
 * Whether a choice of the user's lets the write through when no GitHub rule of theirs decides:
 * the agent's own command that names it (one the user's rule or answer let run, for a merge or a
 * destructive change), Bypass inside the user's organisations, or a `PushTo` rule outside them,
 * where a merge needs Bypass as well.
 */
async function letThrough(task: Task, { why, outside, held }: Read): Promise<boolean> {
  if (coveringCall(task.id, held) !== null) {
    return true
  }
  if (why === 'danger') {
    return false
  }
  const bypass = async () => (await permissionModeOf(task)) === 'bypassPermissions'
  if (!outside) {
    return bypass()
  }
  const owner = held.repo?.split('/')[0]?.toLowerCase() ?? ''
  const rules = (await allowedOwners(task.id)).get(owner)
  const passes = rules !== undefined && (why === 'outside' || (await bypass()))
  countRuleHits(passes ? rules : [])
  return passes
}

/** The rules Always would add: one per ordinary kind at the write's repository; none for merges. */
function alwaysRules(read: Read, held: string | null): string[] {
  const ordinary = read.held.kinds.filter((kind) => (GITHUB_KINDS as readonly string[]).includes(kind))
  if (held !== null || ordinary.length !== read.held.kinds.length) {
    return []
  }
  return ordinary.map((kind) => githubRuleText(kind, read.held.repo))
}

const quoted = (command: string) => {
  const shown = command.length > 60 ? `${command.slice(0, 57)}...` : command
  return `\`${shown}\``
}

/** The agent's own open command that names the write, whoever let it run, or null. */
function ownCommand(task: Task, held: HeldWrite): string | null {
  const own = coveringCall(task.id, held, 'any')
  return own === null ? null : openCommand(task.id, own)
}

/** Which process sent the write: the agent's own command that names it, or what it started. */
function senderOf(task: Task, held: HeldWrite): string {
  const command = ownCommand(task, held)
  if (command !== null) {
    return `From ${task.title}'s own ${quoted(command)}`
  }
  const running = currentToolCall(task.id, true)?.command ?? null
  return running === null
    ? `From a process ${task.title} started`
    : `From a process ${task.title}'s ${quoted(running)} started`
}

/**
 * The merge as the agent's own `gh pr merge` would read, for the words PERM-19 gives a merge:
 * `--admin` when the agent's command asks for it, or GitHub does not say branch rules let the
 * merge through now, so the card says it goes past them and a notification never answers it.
 */
async function mergeCommand(task: Task, write: EgressWrite, read: Read & { pull: Pull }): Promise<string> {
  const { pull } = read
  const auto = write.merge?.auto === true
  const asked = /(?:^|\s)--admin(?:=\S*)?(?:[\s;&|)]|$)/.test(ownCommand(task, read.held) ?? '')
  const admin = asked || (!auto && (await mergeBlocked(pull.repo, pull.number)))
  const method = write.merge?.method ?? 'merge'
  const { subject, body } = write.merge ?? {}
  const words = [
    typeof subject === 'string' ? ` --subject ${shellQuoted(subject)}` : '',
    typeof body === 'string' ? ` --body ${shellQuoted(body)}` : '',
  ].join('')
  const flags = `${auto ? ' --auto' : ''}${admin ? ' --admin' : ''}${words}`
  return `gh pr merge ${String(pull.number)} -R ${pull.repo} --${method}${flags}`
}

type Pull = NonNullable<Read['pull']>

/** Whether the PR a merge names is one of the agent's own, linked to it as it opened or took it. */
const ownPr = (task: Task, { repo, number }: Pull) =>
  task.pr_urls.some((url) => url.toLowerCase() === `https://github.com/${repo}/pull/${String(number)}`.toLowerCase())

/** Why the request asks: the rule or reason, whose PR a merge is, and which process sent it. */
function reasonOf(task: Task, read: Read, held: string | null, from: string): string {
  const also = read.outside && read.why !== 'outside' ? ', and this one is outside your organisations' : ''
  const why = held === null ? `${REASONS[read.why]}${also}` : `Your Ask rule holds this: ${held}`
  if (read.pull === null) {
    return `${why}. ${from}`
  }
  const whose = ownPr(task, read.pull) ? 'It is' : 'It is not'
  return `${why}. ${whose} ${task.title}'s own PR. ${from}`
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
      kinds: [...read.held.kinds],
      why: read.why,
      danger: read.dangers[0]?.kind ?? null,
      method: write.method,
      path: write.path,
      refs: write.refs,
      mutations: write.mutations,
    },
  })
}

/** A write outside asks for care as the push check's does; a write Seti cannot word, as a write. */
function cautionOf(read: Read): 'outward' | 'write' | undefined {
  if (read.outside) {
    return 'outward'
  }
  return read.pull === null || read.dangers.length > 0 ? 'write' : undefined
}

/** The words of a write that destroys: each change, then the write itself where it does more. */
function dangerWords(write: EgressWrite, { dangers, held }: Read, from: string): RequestPlain {
  const unread = write.kind === 'push' && write.merge !== null && write.refs.length === 0
  const changes = unread ? [] : dangers.map((danger) => dangerHeadline(danger, held.repo, write.method))
  const more =
    write.kind === 'push' ? write.merge !== null || write.refs.length > dangers.length : write.mutations.length > 1
  return dangerPlain([...changes, ...(more ? [writeHeadline(write)] : [])], from)
}

/** The request's words: a destructive change, a merge as PERM-19 words it, or Seti's headline. */
async function wordsOf(task: Task, write: EgressWrite, read: Read, from: string) {
  if (read.dangers.length > 0) {
    return { plain: dangerWords(write, read, from) }
  }
  return read.pull === null
    ? { plain: writePlain(write, from) }
    : { shell: { command: await mergeCommand(task, write, { ...read, pull: read.pull }), pins: true } }
}

/** Asks the user and waits for the answer, while the proxy holds the request open. */
async function askUser(task: Task, write: EgressWrite, read: Read, held: string | null): Promise<EgressWriteAnswer> {
  await auditHeld(task, write, read, false)
  const from = senderOf(task, read.held)
  const words = await wordsOf(task, write, read, from)
  const caution = cautionOf(read)
  const install = (await timeoutSettings.get()).request_timeout_minutes
  const ids: string[] = []
  const result = await askAboutEgressWrite(
    task.id,
    {
      tool: 'GitHub',
      input: { request: `${write.method} ${write.host}${write.path}`, repository: read.held.repo, refs: write.refs },
      reason: reasonOf(task, read, held, from),
      suggestions: alwaysRules(read, held),
      ...words,
      ...(caution === undefined ? {} : { caution }),
      timeoutMinutes: Math.min(install, EGRESS_HOLD_MINUTES),
      opened: (id) => {
        ids.push(id)
      },
    },
    [],
  )
  const [id] = ids
  if (result.behavior === 'allow') {
    await auditHeld(task, write, read, true)
    return read.pull === null || id === undefined ? ALLOW : shownHead(id)
  }
  const timedOut = id !== undefined && (await permissionRequests.get(id))?.timed_out === true
  return timedOut ? unansweredAnswer(write) : deniedAnswer(write, result.message)
}

/**
 * The user's Allow for a merge, held to the head commit its card showed when they answered, so a
 * push after it appeared fails the merge; a card that showed none lets it through as it is.
 */
async function shownHead(id: string): Promise<EgressWriteAnswer> {
  const shown = (await permissionRequests.get(id))?.plain?.actions.find((action) => COMMIT_ID.test(action.hint ?? ''))
  return shown?.hint === undefined ? ALLOW : { allow: true, head: shown.hint }
}

/** Writes waiting for the user, by agent, write and body; only a retry shares an answer. */
const holding = new Map<string, Promise<EgressWriteAnswer>>()

async function holdOpen(task: Task, write: EgressWrite, read: Read, held: string | null): Promise<EgressWriteAnswer> {
  const key = [task.id, write.method, write.path, ...write.refs, write.merge?.node ?? '', write.digest ?? ''].join(' ')
  const waiting = holding.get(key)
  if (waiting !== undefined) {
    return waiting
  }
  const asked = askUser(task, write, read, held).finally(() => holding.delete(key))
  holding.set(key, asked)
  return asked
}

/**
 * Decides a credentialed GitHub write an agent's proxy read, whichever process sent it, by the
 * user's `GitHub(...)` rules first (Deny over Ask over Allow), then the agent's own command, a
 * `PushTo` rule or Bypass. Anything else asks, holding the write open until the user answers.
 */
export async function decideEgressWrite(taskId: string, sent: EgressWrite): Promise<EgressWriteAnswer> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return deniedAnswer(sent, 'This agent no longer exists in Seti.')
  }
  const write = await byRepoName(sent)
  const read = await readWrite(task, write)
  const verdict = await githubVerdict(task.id, read.held.kinds, read.held.repo)
  if (verdict?.behavior === 'deny') {
    return deniedAnswer(write, `Your Deny rule ${verdict.rule} refuses it.`)
  }
  if (verdict?.behavior === 'ask') {
    const answered = coveringCall(task.id, read.held, 'answered') !== null
    return answered ? ALLOW : holdOpen(task, write, read, verdict.rule)
  }
  if (verdict?.behavior === 'allow' || (await letThrough(task, read))) {
    return ALLOW
  }
  return holdOpen(task, write, read, null)
}

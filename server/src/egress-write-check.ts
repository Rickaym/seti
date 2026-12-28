import {
  COMMIT_ID,
  EGRESS_HOLD_MINUTES,
  GITHUB_KINDS,
  githubRuleText,
  REQUEST_REASONS,
  type EgressWrite,
  type EgressWriteAnswer,
  type Task,
} from '@seti/shared'
import { audit } from './audit.js'
import { endLater, joinAudited, saveAudited, stopAudited } from './audited-calls.js'
import { permissionModeOf } from './bypass-mode.js'
import { tasks } from './db.js'
import { dangerHeadline, dangerPlain } from './egress-danger-words.js'
import { mergeBlocked } from './egress-github-facts.js'
import { coveringCall, type HeldWrite } from './egress-grants.js'
import { githubVerdict, type RuleVerdict } from './egress-rules-check.js'
import {
  byRepoName,
  directTargets,
  mergeTargets,
  movesBase,
  readWrite,
  type MergeTargets,
  type Read,
  type Why,
} from './egress-write-read.js'
import { deniedAnswer, unansweredAnswer, writeHeadline, writePlain } from './egress-write-words.js'
import { allowedOwners } from './outward-push.js'
import { askAboutEgressWrite } from './permission-requests.js'
import { shellQuoted } from './policy/command-argv.js'
import { newPr } from './request-prs.js'
import { countRuleHits } from './rule-hits.js'
import { WRITE_TOOL } from './store/audited-calls.js'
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
 * destructive change), a `PushTo` rule outside the user's organisations, or Bypass inside them.
 */
async function letThrough(task: Task, { why, held }: Read): Promise<boolean> {
  if (coveringCall(task.id, held) !== null) {
    return true
  }
  if (why === 'danger') {
    return false
  }
  const owner = held.repo?.split('/')[0]?.toLowerCase()
  if (why === 'outside') {
    const rules = owner === undefined ? undefined : (await allowedOwners(task.id)).get(owner)
    countRuleHits(rules ?? [])
    return rules !== undefined
  }
  return (await permissionModeOf(task)) === 'bypassPermissions'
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
  const why = held ?? REASONS[read.why]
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
      danger: read.danger?.kind ?? null,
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
  return read.pull === null || read.danger !== null ? 'write' : undefined
}

/** The request's words: a destructive change, a merge as PERM-19 words it, or Seti's headline. */
async function wordsOf(task: Task, write: EgressWrite, read: Read, from: string) {
  if (read.danger !== null) {
    const plain = dangerPlain(dangerHeadline(read.danger, read.held.repo, write.method), from)
    const all = { text: writeHeadline(write), title: null, quoted: false }
    return { plain: write.mutations.length > 1 ? { ...plain, actions: [...plain.actions, all] } : plain }
  }
  return read.pull === null
    ? { plain: writePlain(write, from) }
    : { shell: { command: await mergeCommand(task, write, { ...read, pull: read.pull }), pins: true } }
}

/** The request as its card and record show it. */
const requestInput = (write: EgressWrite, read: Read) => ({
  request: `${write.method} ${write.host}${write.path}`,
  repository: read.held.repo,
  refs: write.refs,
})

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
      tool: WRITE_TOOL,
      input: requestInput(write, read),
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

/** What tells one write from another: its request, refs and body. */
const writeKey = (write: EgressWrite): string =>
  [write.method, write.path, ...write.refs, write.merge?.node ?? '', write.digest ?? ''].join(' ')

/** Writes waiting for the user, by agent, write and body; only a retry shares an answer. */
const holding = new Map<string, Promise<EgressWriteAnswer>>()

async function holdOpen(task: Task, write: EgressWrite, read: Read, held: string | null): Promise<EgressWriteAnswer> {
  const key = `${task.id} ${writeKey(write)}`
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
 * user's `GitHub(...)` rules first (Deny over Ask over Audit over Allow), then the agent's own
 * command, a `PushTo` rule or Bypass. Anything else asks, holding the write open until the user
 * answers.
 */
export async function decideEgressWrite(taskId: string, sent: EgressWrite): Promise<EgressWriteAnswer> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return deniedAnswer(sent, 'This agent no longer exists in Seti.')
  }
  const write = await byRepoName(sent)
  const read = await readWrite(task, write)
  const targets = once(async () => mergeTargets(write, read))
  const verdict = await verdictOn(task, write, read, targets)
  if (verdict?.behavior === 'audit') {
    return letAudited(task, write, { read, verdict, targets })
  }
  if (verdict === null) {
    return (await letThrough(task, read)) ? ALLOW : holdOpen(task, write, read, null)
  }
  return byVerdict(task, write, read, verdict)
}

/** What the user's GitHub rules say of the write, a merge read against the branches given. */
const verdictOn = async (task: Task, write: EgressWrite, read: Read, targets: () => Promise<MergeTargets>) =>
  githubVerdict(task.id, {
    kinds: read.held.kinds,
    repo: read.held.repo,
    targets: async () => (await targets()).branches,
    moves: async () => movesBase(write, read),
  })

/** Follows a rule that settles a write at once: it runs, is refused, or asks unless answered. */
async function byVerdict(
  task: Task,
  write: EgressWrite,
  read: Read,
  verdict: Exclude<RuleVerdict, { behavior: 'audit' }>,
): Promise<EgressWriteAnswer> {
  if (verdict.behavior === 'allow') {
    return ALLOW
  }
  if (verdict.behavior === 'deny') {
    return deniedAnswer(write, `Your Deny rule ${verdict.rule} refuses it.`)
  }
  const answered = coveringCall(task.id, read.held, 'answered') !== null
  return answered ? ALLOW : holdOpen(task, write, read, HELD_BY[verdict.behavior](verdict.rule))
}

/** Why a rule of the user's holds a write, which offers no Always. */
const HELD_BY = {
  ask: (rule: string) => `Your Ask rule holds this: ${rule}`,
  unread: (rule: string) => `Your rule ${rule} names a branch, and GitHub did not say which one this merges into`,
  moves: (rule: string) => `Your rule ${rule} names a branch, and this may change where a pull request merges`,
  unplaced: (rule: string) => `Your rule ${rule} names a repository, and GitHub did not say which one this merges in`,
}

/** The work, done at most once however often it is asked for. */
function once<T>(work: () => Promise<T>): () => Promise<T> {
  let done: Promise<T> | undefined
  return async () => {
    done ??= work()
    return done
  }
}

/** What an Audit rule names of a write, and what GitHub said of the merge's branches. */
interface Audited {
  read: Read
  verdict: Extract<RuleVerdict, { behavior: 'audit' }>
  targets: () => Promise<MergeTargets>
}

/**
 * Lets a write an Audit rule names through once it is saved: by the rules when they cover all of
 * it, else where the agent's own command or Bypass would. The user's answer to its command stands
 * for it, unsaved, since they saw it. A write Seti cannot save asks.
 */
async function letAudited(task: Task, write: EgressWrite, audited: Audited): Promise<EgressWriteAnswer> {
  const { read, verdict } = audited
  if (coveringCall(task.id, read.held, 'answered') !== null) {
    return ALLOW
  }
  if (!verdict.covers && !(await letThrough(task, read))) {
    return holdOpen(task, write, read, REQUEST_REASONS.auditMore.text)
  }
  const saved = await saveWrite(task, write, audited)
  if (!saved.done) {
    return holdOpen(task, write, read, REQUEST_REASONS.auditUnsaved.text)
  }
  if (verdict.branched && !(await sameTargets(write, audited))) {
    await stopAudited(saved.id)
    const again = await verdictOn(
      task,
      write,
      read,
      once(async () => mergeTargets(write, read)),
    )
    return again === null || again.behavior === 'audit' || again.behavior === 'allow'
      ? holdOpen(task, write, read, REQUEST_REASONS.auditMoved.text)
      : byVerdict(task, write, read, again)
  }
  if (saved.id !== null && saved.callId === null) {
    endLater(saved.id)
  }
  return ALLOW
}

/** Whether the write still merges into the branches it was saved with, read again from GitHub. */
async function sameTargets(write: EgressWrite, { read, targets }: Audited): Promise<boolean> {
  const before = (await targets()).branches
  const { branches } = await directTargets(write, read)
  return branches.length === before.length && branches.every((branch, i) => branch !== null && branch === before[i])
}

/** The write as its record shows it, a merge with its PR and the branch GitHub said it goes into. */
async function recordWords(write: EgressWrite, { read, targets }: Audited) {
  const { pull } = read
  const target = await targets()
  const branches = target.branches.filter((branch) => branch !== null)
  const danger = read.danger === null ? null : dangerHeadline(read.danger, read.held.repo, write.method)
  const merges = pull === null ? null : `Merge ${pull.repo}#${String(pull.number)}`
  const summary = danger ?? merges ?? writeHeadline(write)
  const plain = writePlain(write, '')
  const said = target.pull === null ? {} : { title: target.pull.title, state: target.pull.state }
  return {
    summary,
    plain: { ...plain, actions: [{ text: summary, title: target.pull?.title ?? null, quoted: false }] },
    prs: pull === null ? [] : [{ ...newPr(pull.repo, pull.number), ...said }],
    branch: read.held.kinds.includes('merge') && branches.length > 0 ? branches.join(', ') : null,
  }
}

/** Whether a write was saved, with its own record and call; no id when it joined its call's. */
interface SavedWrite {
  done: boolean
  id: string | null
  callId: string | null
}

/** Saves the write before it goes on, in the record of the command that makes it when it has one. */
async function saveWrite(task: Task, write: EgressWrite, audited: Audited): Promise<SavedWrite> {
  const { read, verdict } = audited
  const words = await recordWords(write, audited)
  const callId = coveringCall(task.id, read.held, 'any')
  const digest = writeKey(write)
  if (callId !== null && (await joinAudited(task.id, callId, { ...words, digest }))) {
    return { done: true, id: null, callId }
  }
  const command = callId === null ? null : openCommand(task.id, callId)
  const id = await saveAudited(task, {
    tool: WRITE_TOOL,
    callId,
    input: { ...requestInput(write, read), ...(command === null ? {} : { command }) },
    rule: verdict.by,
    words,
    digest,
  })
  return { done: id !== null, id, callId }
}

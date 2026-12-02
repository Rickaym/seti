import os from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import type { PermissionRequest, PlainAction, RequestPlain, Task } from '@seti/shared'
import { tasks } from './db.js'
import { agentGitSeen } from './git.js'
import type { OpenPr } from './github.js'
import { agentGitView } from './outward-folder.js'
import { pushTarget } from './outward-push.js'
import { outwardCalls } from './policy/outward.js'
import { plainCommand, type PlainContext, type PlainWrite } from './policy/plain-command.js'
import { partialCommand } from './policy/plain-partial.js'
import { readOnly } from './policy/read-only.js'
import { knownDetail, prDetails } from './pr-details.js'
import { folderRepo, type PrSource } from './request-prs.js'
import { workingDirs } from './session-options.js'
import { permissionRequests } from './store/permissions.js'

const GIT_TIMEOUT_MS = 5000
/** How long a new request waits for its plain words, read on this machine, before it shows. */
const FIRST_WAIT_MS = 5000
/** How long the second look waits for a PR's title and checks. */
const LATER_WAIT_MS = 15_000

/** What GitHub says of each PR URL: null for one that is not an open PR Seti has read. */
type Lookup = (urls: readonly string[]) => Promise<Map<string, OpenPr | null>>

/** Only what this process already holds, so a new request never waits on GitHub. */
const held: Lookup = async (urls) => Promise.resolve(new Map(urls.map((url) => [url, knownDetail(url)])))

/** GitHub's answer within the wait, once the request shows. */
const asked: Lookup = async (urls) => (await prDetails(urls, LATER_WAIT_MS)).details
const TITLE_CHARS = 200

/** The line's folder, and its reads judged by Seti's read-only list in the agent's folders. */
function contextOf(task: Task, cwd: string | null): PlainContext {
  const home = os.homedir()
  const dirs = [task.cwd, ...workingDirs(task)]
  const policy = cwd === null ? null : { mode: 'ask' as const, rules: [], cwd, dirs, home, classifier: false }
  return { cwd, home, reads: (text) => policy !== null && readOnly(text, policy) }
}

async function currentBranch(task: Task, dir: string): Promise<string | null> {
  const view = await agentGitView(task)
  const at = { dir, place: view.folder }
  const out = await agentGitSeen(GIT_TIMEOUT_MS, at, [], 'symbolic-ref', '--short', '-q', 'HEAD').catch(() => '')
  return out.trim() === '' ? null : out.trim()
}

/** A write with the repository and branch Seti read for it. */
interface Named {
  write: PlainWrite
  repo: string
  branch: string
}

/** The write's repository as gh or the push check reads it; null where Seti cannot name one. */
async function named(task: Task, write: PlainWrite): Promise<Named | null> {
  const { repo, push } = write
  if ('slug' in repo) {
    return { write, repo: repo.slug, branch: '' }
  }
  const found =
    push === undefined
      ? await folderRepo(task, repo.dir).catch(() => null)
      : await pushTarget(task, repo.dir, push.remote).catch(() => null)
  if (found === null) {
    return null
  }
  const branch = push === undefined ? '' : (push.src ?? (await currentBranch(task, repo.dir)) ?? 'the current branch')
  return { write, repo: found, branch }
}

const prUrl = ({ write, repo }: Named) =>
  write.number === null ? null : `https://github.com/${repo}/pull/${String(write.number)}`

/** Text from GitHub or the command as one line a card shows. */
const oneLine = (text: string) => {
  const line = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 3)}...` : line
}

const CI_WORDS: Readonly<Record<string, string>> = {
  success: 'CI passing',
  failure: 'CI failing',
  pending: 'CI running',
  neutral: 'CI neutral',
}
const REVIEW_WORDS: Readonly<Record<string, string>> = {
  approved: 'approved',
  changes_requested: 'changes requested',
  review_required: 'review required',
}

/** What the PR's checks and reviews say, as facts; none for a PR Seti has not read. */
function noteOf(pr: OpenPr | null): string | null {
  if (pr === null) {
    return null
  }
  const parts = [
    CI_WORDS[pr.ci ?? ''] ?? 'No CI result',
    REVIEW_WORDS[pr.review_decision ?? ''],
    pr.draft ? 'draft' : undefined,
  ]
  return parts.filter((part) => part !== undefined).join(', ')
}

/** Whether a merge may take Yes on a notification: its PR is open, ready and its checks pass. */
const mergeReady = (pr: OpenPr | null) => pr !== null && !pr.draft && (pr.ci === 'success' || pr.ci === 'neutral')

/** The plain words of a command whose writes Seti named, with what GitHub says of their PRs. */
async function described(writes: readonly Named[], lookup: Lookup): Promise<RequestPlain> {
  const urls = writes.flatMap((one) => prUrl(one) ?? [])
  const details = urls.length === 0 ? new Map<string, OpenPr | null>() : await lookup(urls)
  const prOf = (one: Named) => details.get(prUrl(one) ?? '') ?? null
  const actions: PlainAction[] = writes.map((one) => {
    const title = one.write.quoted ?? prOf(one)?.title ?? null
    const text = one.write.say({ repo: one.repo, branch: one.branch })
    return { text, title: title === null ? null : oneLine(title), quoted: one.write.quoted !== null }
  })
  const first = writes.find((one) => one.write.merges === true) ?? writes.find((one) => one.write.number !== null)
  const pr = first === undefined ? null : prOf(first)
  const quick = writes.every((one) => !one.write.careful && (one.write.merges !== true || mergeReady(prOf(one))))
  const facts = { message: null, sends: false, edit: null, others: 0, steps: null, accounted: true }
  return { ...facts, actions, note: noteOf(pr), warn: pr?.ci === 'failure', quick }
}

/** What a headline adds to its PR facts: that other steps write too, in the warning tone. */
const UNSAID = 'Other steps also write to GitHub'

/**
 * A headline for a line Seti cannot account for in full: the writes it names, the count of every
 * other step and the steps as written; never quick. Null when it names no write.
 */
async function headlineNow(task: Task, line: string, ctx: PlainContext, lookup: Lookup): Promise<RequestPlain | null> {
  const partial = partialCommand(line, ctx)
  const found = partial === null ? [] : await Promise.all(partial.writes.map(async (write) => named(task, write)))
  const all = found.filter((one): one is Named => one !== null)
  if (partial === null || all.length === 0) {
    return null
  }
  const plain = await described(all, lookup)
  const unsaid = partial.unsaid || all.length < found.length
  const note = [plain.note, unsaid ? UNSAID : null].filter((part) => part !== null).join('. ')
  const steps = partial.steps.map((step) => ({ ...step, write: step.write && all.length === found.length }))
  const others = partial.others + found.length - all.length
  const shown = { note: note === '' ? null : note, warn: plain.warn || unsaid, quick: false, accounted: false }
  return { ...plain, ...shown, others, steps }
}

async function plainNow(task: Task, source: PrSource, lookup: Lookup): Promise<RequestPlain | null> {
  const cwd = source.cwd === undefined ? task.cwd : source.cwd
  const ctx = contextOf(task, cwd)
  const writes = plainCommand(source.command, ctx)
  if (writes === null) {
    return headlineNow(task, source.command, ctx, lookup)
  }
  const found = await Promise.all(writes.map(async (write) => named(task, write)))
  const all = found.filter((one): one is Named => one !== null)
  return all.length === found.length ? described(all, lookup) : null
}

/** The work's answer, or null when it fails or takes longer than `ms`. */
const within = async (work: Promise<RequestPlain | null>, ms: number): Promise<RequestPlain | null> =>
  Promise.race([work.catch(() => null), sleep(ms, null, { ref: false })])

/**
 * A new request's command in plain words, read on the host before it shows, with what Seti
 * already knows of its PRs; null for any command Seti does not account for in full, or when
 * reading its folder takes too long.
 */
export async function plainWords(taskId: string, source: PrSource | undefined): Promise<RequestPlain | null> {
  const task = source === undefined ? undefined : await tasks.get(taskId)
  return task === undefined || source === undefined ? null : within(plainNow(task, source, held), FIRST_WAIT_MS)
}

/** Whether the line writes to a code host, as the push check reads it. */
export const writesUnsaid = (source: PrSource | undefined): boolean =>
  source !== undefined && outwardCalls(source.command, source.cwd ?? null, os.homedir()).length > 0

/**
 * Reads a shown request's plain words again once its PRs' titles and checks had time to arrive,
 * and tells its views when they changed.
 */
export async function refreshPlain(
  request: PermissionRequest,
  source: PrSource,
  show: (request: PermissionRequest) => Promise<void>,
): Promise<void> {
  if (request.plain?.note !== null) {
    return
  }
  const task = await tasks.get(request.task_id)
  if (task === undefined) {
    return
  }
  const plain = await within(plainNow(task, source, asked), 2 * LATER_WAIT_MS)
  if (plain !== null && JSON.stringify(plain) !== JSON.stringify(request.plain)) {
    const updated = await permissionRequests.setPlain(request.id, plain)
    if (updated !== undefined) {
      await show(updated)
    }
  }
}

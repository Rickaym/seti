import os from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { clip, COMMIT_ID, type PermissionRequest, type PlainAction, type RequestPlain, type Task } from '@seti/shared'
import { tasks } from './db.js'
import { agentGitSeen } from './git.js'
import type { OpenPr } from './github.js'
import { agentGitView } from './outward-folder.js'
import { pushTarget } from './outward-push.js'
import { tooLong } from './policy/command-size.js'
import { outwardCalls } from './policy/outward.js'
import { plainCommand, type PlainContext, type PlainWrite } from './policy/plain-command.js'
import { partialCommand } from './policy/plain-partial.js'
import { readOnly } from './policy/read-only.js'
import { freshDetail, prDetails } from './pr-details.js'
import { folderRepo, type PrSource } from './request-prs.js'
import { workingDirs } from './session-options.js'
import { permissionRequests } from './store/permissions.js'

const GIT_TIMEOUT_MS = 5000
/** How long a new request waits for its plain words, read on this machine, before it shows. */
const FIRST_WAIT_MS = 5000
/** How long a look waits for GitHub's answer on a PR's title and checks before it says so. */
const LATER_WAIT_MS = 10_000

/**
 * What GitHub says of each PR URL: null for one it did not show as an open PR, and no entry for
 * one Seti has not read yet.
 */
type Lookup = (urls: readonly string[]) => Promise<Map<string, OpenPr | null>>

/** Only what this process read of the PRs within the last minute, so a new request never waits. */
const held: Lookup = async (urls) => {
  const known = urls.map((url) => [url, freshDetail(url)] as const)
  return Promise.resolve(new Map(known.flatMap(([url, pr]) => (pr === undefined ? [] : [[url, pr] as const]))))
}

/** GitHub's answer within the wait, read again where Seti's copy is older than a minute. */
const asked: Lookup = async (urls) => (await prDetails(urls, LATER_WAIT_MS, 'wait')).details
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
  return clip(line, TITLE_CHARS)
}

const CI_WORDS: Readonly<Record<string, string>> = {
  success: 'CI passing',
  failure: 'CI failing',
  pending: 'CI running',
  neutral: 'CI neutral',
}
/** The note of a PR GitHub did not show to the host's `gh`, which needs access to the repository. */
/** The note while GitHub has not answered for the PR yet; the request has no Yes meanwhile. */
export const READING = 'Reading the PR...'
const UNREAD = "Seti could not read this PR as open; the host's gh login may not see its repository"
const REVIEW_WORDS: Readonly<Record<string, string>> = {
  approved: 'approved',
  changes_requested: 'changes requested',
  review_required: 'review required',
}

/** What the PR's checks and reviews say, as facts, or that Seti is still reading them. */
function noteOf(pr: OpenPr | null | undefined): string {
  if (pr === undefined) {
    return READING
  }
  if (pr === null) {
    return UNREAD
  }
  const parts = [
    CI_WORDS[pr.ci ?? ''] ?? 'No checks on this PR',
    REVIEW_WORDS[pr.review_decision ?? ''],
    pr.draft ? 'draft' : undefined,
  ]
  return parts.filter((part) => part !== undefined).join(', ')
}

/** Whether a merge may take Yes: its PR is open, ready, and its checks pass or there are none. */
const mergeReady = (pr: OpenPr | null | undefined) =>
  pr !== null && pr !== undefined && !pr.draft && (pr.ci === null || pr.ci === 'success' || pr.ci === 'neutral')

/**
 * The head commit a merge's action names, the full id in its hint: where the card pins the merge
 * to it, said so, for auto-merge only as it is enabled; where it cannot, said plainly.
 */
function headWords(head: string, pins: boolean, auto: boolean): Pick<PlainAction, 'detail' | 'hint'> {
  if (!COMMIT_ID.test(head)) {
    return pins ? { detail: 'not pinned to a commit' } : {}
  }
  const short = head.slice(0, 7)
  if (!pins) {
    return { detail: `at ${short}`, hint: head }
  }
  return { detail: auto ? `pinned at ${short} as auto-merge starts` : `pinned at ${short}`, hint: head }
}

/** A command's plain words, and whether they state facts of PRs, which change while it waits. */
export interface Worded {
  plain: RequestPlain
  prs: boolean
}

/** The plain words of a command whose writes Seti named, with what GitHub says of their PRs. */
async function described(writes: readonly Named[], lookup: Lookup, pins = false): Promise<Worded> {
  const urls = writes.flatMap((one) => prUrl(one) ?? [])
  const details = urls.length === 0 ? new Map<string, OpenPr | null>() : await lookup(urls)
  const prOf = (one: Named) => details.get(prUrl(one) ?? '')
  const actions: PlainAction[] = writes.map((one) => {
    const title = one.write.quoted ?? prOf(one)?.title ?? null
    const text = one.write.say({ repo: one.repo, branch: one.branch })
    const at = one.write.merges === true ? headWords(prOf(one)?.head_oid ?? '', pins, one.write.auto === true) : {}
    return { text, title: title === null ? null : oneLine(title), quoted: one.write.quoted !== null, ...at }
  })
  const first = writes.find((one) => one.write.merges === true) ?? writes.find((one) => one.write.number !== null)
  const pr = first === undefined ? null : prOf(first)
  const quick = writes.every((one) => !one.write.careful && (one.write.merges !== true || mergeReady(prOf(one))))
  const message = writes.find((one) => one.write.message !== undefined)?.write.message ?? null
  const facts = { message, sends: false, edit: null, email: null, others: 0, steps: null, accounted: true }
  return {
    plain: { ...facts, actions, note: first === undefined ? null : noteOf(pr), warn: pr?.ci === 'failure', quick },
    prs: urls.length > 0,
  }
}

/** What a headline adds to its PR facts: that other steps write too, in the warning tone. */
const UNSAID = 'Other steps also write to GitHub'

/**
 * A headline for a line Seti cannot account for in full: the writes it names, the count of every
 * other step and the steps as written; never quick. Null when it names no write.
 */
async function headlineNow(
  task: Task,
  line: string,
  { ctx, pins }: { ctx: PlainContext; pins: boolean },
  lookup: Lookup,
): Promise<Worded | null> {
  const partial = partialCommand(line, ctx)
  const found = partial === null ? [] : await Promise.all(partial.writes.map(async (write) => named(task, write)))
  const all = found.filter((one): one is Named => one !== null)
  if (partial === null || all.length === 0) {
    return null
  }
  const { plain, prs } = await described(all, lookup, pins)
  const unsaid = partial.unsaid || all.length < found.length
  const note = [plain.note, unsaid ? UNSAID : null].filter((part) => part !== null).join('. ')
  const steps = partial.steps.map((step) => ({ ...step, write: step.write && all.length === found.length }))
  const others = partial.others + found.length - all.length
  const shown = { note: note === '' ? null : note, warn: plain.warn || unsaid, quick: false, accounted: false }
  return { plain: { ...plain, ...shown, others, steps }, prs }
}

async function plainNow(task: Task, source: PrSource, lookup: Lookup): Promise<Worded | null> {
  const cwd = source.cwd === undefined ? task.cwd : source.cwd
  const ctx = contextOf(task, cwd)
  const writes = plainCommand(source.command, ctx)
  const pins = source.pins === true
  if (writes === null) {
    return headlineNow(task, source.command, { ctx, pins }, lookup)
  }
  const found = await Promise.all(writes.map(async (write) => named(task, write)))
  const all = found.filter((one): one is Named => one !== null)
  return all.length === found.length ? described(all, lookup, pins) : null
}

/** The work's answer, or null when it fails or takes longer than `ms`. */
const within = async (work: Promise<Worded | null>, ms: number): Promise<Worded | null> =>
  Promise.race([work.catch(() => null), sleep(ms, null, { ref: false })])

/**
 * A new request's command in plain words, read on the host before it shows, with what Seti
 * already knows of its PRs; null for any command Seti does not account for in full, or when
 * reading its folder takes too long.
 */
export async function plainWords(taskId: string, source: PrSource | undefined): Promise<RequestPlain | null> {
  const task = source === undefined ? undefined : await tasks.get(taskId)
  const worded =
    task === undefined || source === undefined ? null : await within(plainNow(task, source, held), FIRST_WAIT_MS)
  return worded?.plain ?? null
}

/** Whether the line writes to a code host, as the push check reads it; one too long to read may. */
export const writesUnsaid = (source: PrSource | undefined): boolean =>
  source !== undefined &&
  (tooLong(source.command) || outwardCalls(source.command, source.cwd ?? null, os.homedir()).length > 0)

/**
 * Reads a shown request's plain words again once its PRs' titles and checks had time to arrive,
 * then every half minute while it waits and they state PR facts, so a merge takes Yes once its
 * checks pass and loses it once they fail; tells its views each time the words change.
 */
export async function refreshPlain(
  request: PermissionRequest,
  source: PrSource,
  show: (request: PermissionRequest) => Promise<void>,
): Promise<void> {
  const task = await tasks.get(request.task_id)
  const read = async () => (task === undefined ? null : within(plainNow(task, source, asked), 2 * LATER_WAIT_MS))
  await watchPlain(request.plain, read, async (plain) => {
    if (plain === null) {
      return (await permissionRequests.get(request.id))?.state === 'pending'
    }
    const updated = await permissionRequests.setPlain(request.id, plain)
    if (updated !== undefined) {
      await show(updated)
    }
    return updated !== undefined
  })
}

/** How long a waiting request's PR facts stand before Seti reads them again. */
const REREAD_MS = 30_000
/** How soon Seti asks again for a PR GitHub has not answered for yet. */
const READING_RETRY_MS = 3000

/**
 * Reads the words and hands them to `keep` when they changed, null when not; `keep` says whether
 * the request still waits. Reads again after `everyMs` while it waits and they state PR facts.
 */
export async function watchPlain(
  shown: RequestPlain | null,
  read: () => Promise<Worded | null>,
  keep: (plain: RequestPlain | null) => Promise<boolean>,
  everyMs: number = REREAD_MS,
): Promise<void> {
  const worded = await read()
  if (worded === null) {
    return
  }
  const changed = JSON.stringify(worded.plain) !== JSON.stringify(shown)
  const waiting = await keep(changed ? worded.plain : null)
  if (waiting && worded.prs) {
    const reading = worded.plain.note?.startsWith(READING) === true
    await sleep(reading ? Math.min(everyMs, READING_RETRY_MS) : everyMs, undefined, { ref: false })
    await watchPlain(worded.plain, read, keep, everyMs)
  }
}

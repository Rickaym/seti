import {
  agentTexts,
  CITE_MAX_AGE_MS,
  CITE_PART_MIN_CHARS,
  citedText,
  oneLine,
  rowEvents,
  splitHandover,
  receiptAge,
  receiptLength,
  USER_TEXT_CHARS,
  withoutHidden,
  type StoredRuntime,
  type Task,
  type TeamMessage,
  type UserWordsAck,
  type UserWordsReceipt,
} from '@seti/shared'
import { audit } from './audit.js'
import { now, tasks } from './db.js'
import { HttpError } from './http.js'
import { redactCredentials, redactSecrets } from './scrub.js'
import { teamMembers } from './store/team.js'
import { userWords, type UserAnswerRow, type UserMessageRow } from './store/user-words.js'
import type { Recipient, TaskRecipient, TeamAuthor } from './team-recipient.js'

/** How many of the user's newest messages and answers an excerpt is matched against. */
const SCAN_MESSAGES = 200
const SCAN_ANSWERS = 100
const BEFORE_ROWS = 40
const MIN_FOLDED = 2

export const CITE_REFUSALS = {
  public: 'cite goes only with a direct message: set to to one agent.',
  agentsOnly: "Only an agent cites the user's words to another agent.",
  toEa: 'cite does not go to the EA, which speaks for the user already.',
  workspace: "That agent is in another workspace; the user's words do not cross workspaces.",
  runtime:
    'That agent runs on Gemini, where Seti cannot yet keep a receipt it reads out of other readers of its ' +
    'transcript, so a receipt does not go to it. Nothing was sent.',
  short: 'Give at least 2 visible characters of the words to cite.',
  none:
    "No message or answer the user gave you contains those words. Quote the user's own words exactly; " +
    "words the EA relayed, other agents' messages, imported history and updates cannot be cited. Nothing was sent.",
  old: "The user's words that match are older than 24 hours, so they cannot be cited. Ask the user again; nothing was sent.",
  long: `That message of the user is longer than ${String(USER_TEXT_CHARS)} characters, and a receipt carries all of it or nothing. Nothing was sent.`,
} as const

const ambiguous = (count: number) =>
  `Those words match ${String(count)} different messages or answers the user gave you in the last 24 hours. ` +
  'Quote more of the one you mean; nothing was sent.'

/** A message or an answer the user gave the citing agent, as an excerpt is matched against it. */
type Candidate = { kind: 'message'; row: UserMessageRow } | { kind: 'answer'; row: UserAnswerRow }

export const clean = (text: string) => redactSecrets(redactCredentials(text))

/** Runtimes whose transcript rows Seti can hide a receipt read in; Gemini's it cannot yet. */
const PRIVATE_READS: ReadonlySet<StoredRuntime> = new Set(['claude', 'codex'])

export const keepsReadsPrivate = (task: Pick<Task, 'runtime'>) => PRIVATE_READS.has(task.runtime)

/** The user's own part of a message; a brief Seti appended to a first message is never theirs. */
export const ownPart = (text: string) => splitHandover(text)?.prompt ?? text

/** Text as excerpts compare: no hidden characters, whitespace folded to one space, lower case. */
const fold = (text: string) => oneLine(withoutHidden(text).text).toLowerCase()

/** The longest proper prefix of each prefix of `pattern` that is also its suffix. */
function prefixTable(pattern: string): number[] {
  const table = Array.from({ length: pattern.length }, () => 0)
  let k = 0
  for (let i = 1; i < pattern.length; i += 1) {
    while (k > 0 && pattern.charCodeAt(i) !== pattern.charCodeAt(k)) {
      k = table[k - 1] ?? 0
    }
    k += pattern.charCodeAt(i) === pattern.charCodeAt(k) ? 1 : 0
    table[i] = k
  }
  return table
}

interface Pattern {
  folded: string
  table: number[]
  whole: boolean
}

/** Whether `text` holds the pattern, in one pass over it. */
function holds(text: string, pattern: Pattern): boolean {
  const { folded, table } = pattern
  let k = 0
  for (let i = 0; i < text.length; i += 1) {
    while (k > 0 && text.charCodeAt(i) !== folded.charCodeAt(k)) {
      k = table[k - 1] ?? 0
    }
    k += text.charCodeAt(i) === folded.charCodeAt(k) ? 1 : 0
    if (k === folded.length) {
      return true
    }
  }
  return false
}

const partsOf = (found: Candidate): string[] =>
  found.kind === 'message' ? [found.row.text] : [...found.row.answer.selected, found.row.answer.other ?? '']

/** A short excerpt must equal a whole message or picked option; a longer one may be part of one. */
const matches = (pattern: Pattern, found: Candidate) =>
  partsOf(found).some((part) => (pattern.whole ? fold(part) === pattern.folded : holds(fold(part), pattern)))

const wordsKey = (found: Candidate) => partsOf(found).map(fold).join('\n')

const saidAt = (found: Candidate) => found.row.said_at

async function candidates(taskId: string, at: string): Promise<Candidate[]> {
  const [said, answered] = await Promise.all([
    userWords.messages(taskId, SCAN_MESSAGES, at),
    userWords.answers(taskId, SCAN_ANSWERS, at),
  ])
  const all: Candidate[] = [
    ...said.map((row) => ({ kind: 'message' as const, row: { ...row, text: ownPart(row.text) } })),
    ...answered.map((row) => ({ kind: 'answer' as const, row })),
  ]
  return all.sort((a, b) => Date.parse(saidAt(b)) - Date.parse(saidAt(a)))
}

/** The one citable entry the excerpt names, or the refusal the citing agent reads. */
function pick(found: readonly Candidate[], excerpt: string, at: number): Candidate {
  const folded = fold(excerpt)
  if (folded.length < MIN_FOLDED) {
    throw new HttpError(400, CITE_REFUSALS.short)
  }
  const pattern = { folded, table: prefixTable(folded), whole: folded.length < CITE_PART_MIN_CHARS }
  const hits = found.filter((entry) => matches(pattern, entry))
  const fresh = hits.filter((entry) => Date.parse(saidAt(entry)) >= at - CITE_MAX_AGE_MS)
  const [newest] = fresh
  if (newest === undefined) {
    throw new HttpError(409, hits.length === 0 ? CITE_REFUSALS.none : CITE_REFUSALS.old)
  }
  const distinct = new Set(fresh.map(wordsKey)).size
  if (distinct > 1) {
    throw new HttpError(409, ambiguous(distinct))
  }
  return newest
}

/** The citing agent's last text before row `id` in the same session, its middle clipped. */
async function textBefore(taskId: string, id: number): Promise<string | undefined> {
  const rows = await userWords.agentRowsBefore(taskId, id, BEFORE_ROWS)
  const text = rows.map((row) => agentTexts(rowEvents(row)).join('\n')).find((words) => words.trim() !== '')
  return text === undefined ? undefined : citedText(clean(text).trim())
}

async function receiptOf(found: Candidate, citing: { taskId: string; handle: string }): Promise<UserWordsReceipt> {
  const base = {
    task_id: citing.taskId,
    handle: citing.handle,
    said_at: found.row.said_at,
    later: await userWords.laterCount(citing.taskId, found.row.said_at),
  }
  if (found.kind === 'message') {
    const { id, text, files } = found.row
    const before = await textBefore(citing.taskId, id)
    return {
      ...base,
      kind: 'message',
      source_id: String(id),
      words: clean(text),
      ...(files.length === 0 ? {} : { files }),
      ...(before === undefined ? {} : { before }),
    }
  }
  const { id, header, prompt, options, answer } = found.row
  const shown = options.map(({ label, description }) => ({
    label: clean(label),
    description: description === null ? null : clean(description),
  }))
  return {
    ...base,
    kind: 'answer',
    source_id: id,
    words: clean(answer.other ?? ''),
    picked: answer.selected.map(clean),
    question: { header: clean(header), prompt: clean(prompt), options: shown },
  }
}

/**
 * Seti's copy of the user's words an agent names with an excerpt, for a direct message to another
 * agent of its workspace; refused, before anything is sent, when nothing citable matches.
 */
export async function citeFor(author: TeamAuthor, to: Recipient, excerpt: string): Promise<UserWordsReceipt> {
  if (author.kind !== 'task') {
    throw new HttpError(403, CITE_REFUSALS.agentsOnly)
  }
  if (to.kind !== 'task') {
    throw new HttpError(400, CITE_REFUSALS.toEa)
  }
  const citing = await tasks.get(author.taskId)
  if (citing === undefined) {
    throw new HttpError(404, 'Task not found')
  }
  if (citing.workspace_id !== to.task.workspace_id) {
    throw new HttpError(409, CITE_REFUSALS.workspace)
  }
  if (!keepsReadsPrivate(to.task)) {
    throw new HttpError(409, CITE_REFUSALS.runtime)
  }
  const found = pick(await candidates(citing.id, now()), excerpt, Date.now())
  const handle = (await teamMembers.get(citing.id))?.handle ?? citing.id
  const receipt = await receiptOf(found, { taskId: citing.id, handle })
  if (receiptLength(receipt) > USER_TEXT_CHARS) {
    throw new HttpError(409, CITE_REFUSALS.long)
  }
  return receipt
}

/** A public post carries no receipt. */
export function refusePublicCite(cite: string | undefined): void {
  if (cite !== undefined) {
    throw new HttpError(400, CITE_REFUSALS.public)
  }
}

/** What the citing agent learns: that the receipt went, of which kind and time, and its length. */
export const receiptAck = (receipt: UserWordsReceipt): UserWordsAck => ({
  kind: receipt.kind,
  said_at: receipt.said_at,
  characters: receiptLength(receipt),
})

/** A receipt delivered is audited with ids, times and its length, never the user's words. */
export async function auditReceipt(message: TeamMessage, to: TaskRecipient, receipt: UserWordsReceipt): Promise<void> {
  const length = receiptLength(receipt)
  const what = receipt.kind === 'message' ? 'message' : 'answer'
  await audit.record({
    actor: 'agent',
    kind: 'team.user_words_shown',
    subject_type: 'task',
    subject_id: to.task.id,
    summary: `@${receipt.handle} showed @${to.member.handle} the user's own ${what}, said ${receiptAge(receipt.said_at, Date.now())} before (${String(length)} characters)`,
    detail: {
      message_id: String(message.id),
      from_task_id: receipt.task_id,
      to_task_id: to.task.id,
      source_kind: receipt.kind,
      source_id: receipt.source_id,
      said_at: receipt.said_at,
      length,
      later: receipt.later,
    },
  })
}

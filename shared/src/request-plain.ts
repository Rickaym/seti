import { z } from 'zod'
import { clip, inQuotes } from './clip.js'
import { orDefault, type ResponseSchema } from './lenient.js'

/** One write a request's command makes, in plain words. */
export interface PlainAction {
  /** What it does, named by Seti from the parsed command: "Merge acme/web#582 by squash". */
  text: string
  /** The PR's title as GitHub gives it, or the title the command itself sets; null with none. */
  title: string | null
  /** Whether the title is the agent's own words from the command rather than GitHub's. */
  quoted: boolean
  /** What the text names, for its tooltip: the id behind a Slack channel given by name. */
  hint?: string
  /** What a view shows muted beside the line, such as the number a WhatsApp name belongs to. */
  detail?: string
}

/** One step of a shell line as written, and whether it is a write the actions name. */
export interface PlainScriptStep {
  text: string
  write: boolean
}

/** The argument holding a send's message, which the user may edit where the request quotes it. */
export interface MessageEdit {
  /** The argument's name in the call, such as `message` or `initial_comment`. */
  field: string
  /** The most characters the destination takes in one message. */
  max: number
  /** Whether a mention such as @here in the text notifies everyone, which asks for a careful read. */
  broadcasts: boolean
  /** The subject argument the user may edit beside the message; null when the call sets none. */
  subject: string | null
  /** The HTML argument Seti writes again from the edited text; null when the call has none. */
  html: string | null
  /** Whether that HTML formats beyond paragraphs and line breaks, which an edit simplifies. */
  simplifies: boolean
  /** Where the message stands in a command line `field` holds; absent for a tool's own argument. */
  argv?: CommandArgument
}

/** The argument of a sender's command line that holds its message, as an edit rewrites it. */
export interface CommandArgument {
  /** The argument's index in the command line, its program's name counted as 0. */
  word: number
  /** What stands before the message in the same argument, such as `--message=`; empty for none. */
  flag: string
  /** The message as the command passes it. */
  value: string
  /** The Ask rule that marks the command as a sender, such as `Bash(chat-cli send:*)`. */
  rule: string
  /** How many words at its start name the command, which the rule's pattern gives. */
  lead: number
}

/**
 * How a send keeps the line breaks its destination would otherwise join, which the user may pick
 * before it goes: the arguments that do it and what the request shows then.
 */
export interface KeepBreaks {
  /** The arguments that keep every line break, such as `content_type: text/plain`. */
  args: Record<string, string>
  /** The message as its readers will see it with those arguments. */
  message: string
  /** The format then, such as "Plain text". */
  format: string
  /** What picking it changes, for its tooltip. */
  hint: string
}

/** An email a request sends, saves or forwards, as its header reads; every address in full. */
export interface PlainEmail {
  to: string[]
  cc: string[]
  bcc: string[]
  /**
   * The subject as sent, empty for none; a reply's is "Re:" and its thread's subject. Null when
   * the tool sets none and Seti has not seen the thread, as on a forward.
   */
  subject: string | null
  /**
   * The subject of the thread a reply, or a send or draft into a thread, answers, as an earlier
   * read of the agent's turn named it: one clean line, without "Re:". Null when Seti has not seen
   * it or the email answers no thread.
   */
  thread: string | null
  /**
   * The fact the note opens with on the message the email answers or forwards, as a read named
   * it; it quotes that message's sender, so it holds words that are not Seti's. Null with none.
   */
  answered: string | null
  /** The names of the files it attaches. */
  attachments: string[]
  /** Whether Gmail adds the user's signature under the text. */
  signature: boolean
}

/**
 * The message a reply answers, as the agent's own earlier reads in the turn showed it, for the
 * user's eyes only: other people wrote it, so it never goes back to an agent or the EA. Seti
 * cleans and caps every field on the server; the page shows it as plain text.
 */
export interface PlainReplying {
  /**
   * `reply` when the read showed the message being answered, `start` when it showed only the
   * thread's first message, which the page names as who started the thread, no more.
   */
  kind: 'reply' | 'start'
  /** The email thread's subject, or the Slack channel or person the thread is in. */
  where: string
  /** Who wrote the message being answered; null when the read did not say. */
  from: string | null
  /** What tells that writer apart from another of the same name, such as a Slack user id. */
  fromHint: string | null
  /** When it was written, as its source stated it; null when the read did not say. */
  at: string | null
  /** Its text with its line breaks, secrets redacted; null when the read showed none. */
  excerpt: string | null
  /** Whether Seti cut the text short, so the page says the rest is not shown. */
  cut: boolean
}

/**
 * A request's command in plain words, decided by Seti from the parsed command and present only
 * when that command is wholly accounted for; the command as written stays one tap away.
 */
export interface RequestPlain {
  /** One line per write, at most two. */
  actions: PlainAction[]
  /** Facts about the PR, such as "CI passing, approved"; null with none. */
  note: string | null
  /** Whether the note reads in the warning tone, as when the PR's checks fail. */
  warn: boolean
  /** Whether a notification may answer it with Yes and No. */
  quick: boolean
  /** The message a send carries, as its readers will see it, with each link's real address. */
  message: string | null
  /** Whether allowing it sends something to people, so Allow reads Send. */
  sends: boolean
  /** The message argument the user may edit in place; null when the call has none. */
  edit: MessageEdit | null
  /** How the send keeps the line breaks its destination joins; absent when it joins none. */
  breaks?: KeepBreaks
  /**
   * How a send's text is formatted as it goes, such as "Markdown" or "Plain text", shown after the
   * note; absent when Seti does not say. A label for the page, never a fact to read aloud.
   */
  format?: string
  /** The email's header for a mail call; null for any other call. */
  email: PlainEmail | null
  /** How many steps of the line the actions leave out; 0 when they account for all of it. */
  others: number
  /** Every step of a line Seti cannot account for in full, as written; null otherwise. */
  steps: PlainScriptStep[] | null
  /** Whether the words state the whole call; a headline or the generic form does not. */
  accounted: boolean
  /** The note a deny starts with, telling the agent how to make the call again; absent for none. */
  denyNote?: string
  /** True on the generic form of a server Seti does not recognise as a messaging service. */
  unrecognised?: boolean
  /** How Seti read a call of a server it does not recognise, or why it did not read it as a send. */
  reading?: string
  /** What a reply answers, when the agent read it earlier; absent when Seti has not seen it. */
  replying?: PlainReplying
}

const messageEditSchema = z.object({
  field: z.string(),
  max: z.number().int().positive(),
  broadcasts: orDefault('broadcasts', z.boolean(), false),
  subject: orDefault('subject', z.string().nullable(), null),
  html: orDefault('html', z.string().nullable(), null),
  simplifies: orDefault('simplifies', z.boolean(), false),
  argv: z
    .object({
      word: z.number().int().nonnegative(),
      flag: z.string(),
      value: z.string(),
      rule: z.string(),
      lead: z.number().int().positive(),
    })
    .exactOptional(),
}) satisfies ResponseSchema<MessageEdit>

const keepBreaksSchema = z.object({
  args: z.record(z.string(), z.string()),
  message: z.string(),
  format: orDefault('format', z.string(), 'Plain text'),
  hint: z.string(),
}) satisfies ResponseSchema<KeepBreaks>

const plainEmailSchema = z.object({
  to: orDefault('to', z.array(z.string()), []),
  cc: orDefault('cc', z.array(z.string()), []),
  bcc: orDefault('bcc', z.array(z.string()), []),
  subject: orDefault('subject', z.string().nullable(), null),
  thread: orDefault('thread', z.string().nullable(), null),
  answered: orDefault('answered', z.string().nullable(), null),
  attachments: orDefault('attachments', z.array(z.string()), []),
  signature: orDefault('signature', z.boolean(), false),
}) satisfies ResponseSchema<PlainEmail>

const plainReplyingSchema = z.object({
  kind: orDefault('kind', z.enum(['reply', 'start']), 'reply'),
  where: z.string(),
  from: orDefault('from', z.string().nullable(), null),
  fromHint: orDefault('fromHint', z.string().nullable(), null),
  at: orDefault('at', z.string().nullable(), null),
  excerpt: orDefault('excerpt', z.string().nullable(), null),
  cut: orDefault('cut', z.boolean(), false),
}) satisfies ResponseSchema<PlainReplying>

const plainStepSchema = z.object({
  text: z.string(),
  write: orDefault('write', z.boolean(), false),
}) satisfies ResponseSchema<PlainScriptStep>

const plainActionSchema = z.object({
  text: z.string(),
  title: orDefault('title', z.string().nullable(), null),
  quoted: orDefault('quoted', z.boolean(), false),
  hint: z.string().exactOptional(),
  detail: z.string().exactOptional(),
}) satisfies ResponseSchema<PlainAction>

export const requestPlainSchema = z.object({
  actions: z.array(plainActionSchema).min(1),
  note: orDefault('note', z.string().nullable(), null),
  warn: orDefault('warn', z.boolean(), false),
  quick: orDefault('quick', z.boolean(), false),
  message: orDefault('message', z.string().nullable(), null),
  sends: orDefault('sends', z.boolean(), false),
  edit: orDefault('edit', messageEditSchema.nullable(), null),
  breaks: keepBreaksSchema.exactOptional(),
  format: z.string().exactOptional(),
  email: orDefault('email', plainEmailSchema.nullable(), null),
  others: orDefault('others', z.number().int().nonnegative(), 0),
  steps: orDefault('steps', z.array(plainStepSchema).nullable(), null),
  accounted: orDefault('accounted', z.boolean(), true),
  denyNote: z.string().exactOptional(),
  unrecognised: z.boolean().exactOptional(),
  reading: z.string().exactOptional(),
  replying: plainReplyingSchema.exactOptional(),
}) satisfies ResponseSchema<RequestPlain>

/** One action as a line: its text, then GitHub's title or the agent's quoted one. */
export function plainActionLine(action: PlainAction): string {
  if (action.title === null) {
    return action.text
  }
  return action.quoted ? `${action.text}: "${action.title}"` : `${action.text}: ${action.title}`
}

/** The note without the fact on the message an email answers, when its own block shows that. */
function noteBesideReplying(plain: Pick<RequestPlain, 'note' | 'email' | 'replying'>): string | null {
  const answered = plain.email?.answered ?? null
  if (plain.note === null || plain.replying === undefined || answered === null || !plain.note.startsWith(answered)) {
    return plain.note
  }
  return plain.note.slice(answered.length).replace(/^\. /, '')
}

/**
 * The muted line under the actions: the facts, then the send's format; null when it has neither.
 * The fact on the message an email answers stays out when the request's block shows it.
 */
export function plainFacts(plain: Pick<RequestPlain, 'note' | 'format' | 'email' | 'replying'>): string | null {
  const parts = [noteBesideReplying(plain), plain.format ?? null].filter((part) => part !== null && part !== '')
  return parts.length === 0 ? null : parts.join('. ')
}

/** Every action as one sentence after "Asks to", for a reason line or a spoken announcement. */
export function plainAsk(plain: RequestPlain): string {
  const lines = plain.actions.map((action) => {
    const line = plainActionLine(action)
    return `${line.charAt(0).toLowerCase()}${line.slice(1)}`
  })
  return `${lines.join(', then ')}${plainThread(plain)}${otherSteps(plain)}`
}

/** The most of a thread's subject a one-line summary keeps. */
const THREAD_CHARS = 80

/**
 * The thread an email answers, as ` in "Quarterly numbers"` with its subject cut to `max`; empty
 * when Seti does not know it. Quotes in the subject turn single, so it cannot close Seti's.
 */
export function plainThread(plain: Pick<RequestPlain, 'email'> | null, max = THREAD_CHARS): string {
  const thread = plain?.email?.thread ?? null
  return thread === null ? '' : ` in ${inQuotes(clip(thread, max))}`
}

/** The steps the actions leave out, as ", and 3 other steps"; empty when there are none. */
export function otherSteps(plain: Pick<RequestPlain, 'others'>): string {
  if (plain.others === 0) {
    return ''
  }
  return `, and ${String(plain.others)} other step${plain.others === 1 ? '' : 's'}`
}

/**
 * Yes, Send or Save draft, and No, for words that state the whole call; Allow and Deny for any
 * other. An email that does not leave, a draft, is saved.
 */
export function answerWords(plain: RequestPlain | null) {
  if (plain === null) {
    return { allow: 'Allow', deny: 'Deny' }
  }
  if (!plain.accounted) {
    return { allow: 'Allow', deny: 'Deny' }
  }
  if (plain.sends) {
    return { allow: 'Send', deny: 'No' }
  }
  return { allow: plain.email === null ? 'Yes' : 'Save draft', deny: 'No' }
}

/** Slack's broadcast markup, a user group mention, and the plain words Slack turns into them. */
const BROADCASTS = [
  /<!(?:here|channel|everyone)(?:\|[^>]*)?>/i,
  /<!subteam\^[A-Z0-9]+(?:\|[^>]*)?>/,
  /(?<![\w@])@(?:here|channel|everyone)\b/i,
]

/** Whether a Slack message notifies everyone in its channel or a whole user group. */
export const notifiesEveryone = (text: string) => BROADCASTS.some((pattern) => pattern.test(text))

const escapedHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** Plain text as HTML paragraphs: a blank line starts one, a single break stays a `<br>`. */
export function emailHtml(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .filter((paragraph) => paragraph.trim() !== '')
    .map((paragraph) => `<p>${escapedHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

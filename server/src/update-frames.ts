import {
  CITED_CLIP_MARK,
  CITED_TEXT_CHARS,
  HANDOVER_TAG,
  SECOND_OPINION_TAG,
  type AgentInput,
  type ChannelInput,
  type PrInput,
  type SetiInput,
  type TaskInput,
  type TeamInput,
  type ThreadInput,
  type UserWordsReceipt,
  type WorkspaceInput,
} from '@seti/shared'
import { subtaskNote } from './subtask-prs.js'

const BODY_CHARS = 6000

/** The tags updates reach an agent in; a body may neither open nor close any of them. */
const FRAME_TAGS = [
  'desk-submission',
  'desk-brief',
  'update',
  'team-chat',
  'workspace-edit',
  'channel-event',
  'thread-reply',
  'agent-turn',
  'seti-answer',
  SECOND_OPINION_TAG,
  HANDOVER_TAG,
  'user-words',
  'agent-text',
  'user-text',
]

/** An attribute value that cannot end its quotes or start a tag. */
export const tagAttribute = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** Look-alikes of `<`, `/` and `-`, and characters that hide, which a tag could be spelt with. */
const LESS = '<\\uFF1C\\uFE64\\u2329\\u27E8\\u3008\\u02C2'
const SLASH = '/\\uFF0F\\u2044\\u2215\\u29F8'
const DASH = '\\-\\u2010-\\u2015\\u2212\\uFE58\\uFE63\\uFF0D'
const HIDE =
  '\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\u3164\\uFEFF\\uFFA0'

/** A tag name as a pattern that also matches it with look-alike dashes and hidden characters. */
const HIDDEN_GAP = `[${HIDE}]*`
const ANY_DASH = `[${DASH}]`
const spelt = (tag: string) =>
  tag
    .replace(/[^a-z-]/g, '')
    .replace(/[a-z-]/g, (char, at: number) => [at === 0 ? '' : HIDDEN_GAP, char === '-' ? ANY_DASH : char].join(''))

/**
 * Text in which every opening or closing of the named tags, in any case, reads as plain text,
 * also when spelt with look-alike characters or with hidden characters in it.
 */
export function containTags(text: string, tags: readonly string[]): string {
  const names = tags.map(spelt).join('|')
  return text.replace(new RegExp(`[${LESS}]((?:[\\s${SLASH}${HIDE}])*(?:${names}))(?![a-z${DASH}])`, 'giu'), '&lt;$1')
}

/** A tag's attributes, escaped, each with a leading space; undefined ones are left out. */
const attributesOf = (attributes: Record<string, string | undefined>) =>
  Object.entries(attributes)
    .flatMap(([name, value]) => (value === undefined ? [] : [` ${name}="${tagAttribute(value)}"`]))
    .join('')

/** Text that can neither open nor close any frame. */
const framed = (text: string) => containTags(text, FRAME_TAGS)

/** A frame whose attributes are escaped and whose body cannot close it or fake another frame. */
export function tagged(tag: string, attributes: Record<string, string | undefined>, body: string): string {
  return `<${tag}${attributesOf(attributes)}>\n${framed(body)}\n</${tag}>`
}

const clip = (text: string) => (text.length <= BODY_CHARS ? text : `${text.slice(0, BODY_CHARS)}\n[... clipped]`)

function describePr(input: PrInput): string {
  const about = input.subtask === undefined ? '' : `\n\n${subtaskNote(input.subtask)}`
  const body = input.body === '' ? '' : `\n\n${clip(input.body)}`
  const url = input.url ?? undefined
  return tagged(
    'update',
    { source: input.source, kind: input.kind, subject: input.subject, url },
    `${input.title}${about}${body}`,
  )
}

/** How to answer a direct message so the answer stays between the two of them. */
function directReply(from: string): string {
  const handle = from.startsWith('@') ? from : `@${from}`
  return `\n\nOnly you, ${from} and the user see this. Answer privately: start a chat.md append with the line \`direct ${handle}\`, or post_team_chat with to.`
}

const AGE_UNITS = [
  [86_400_000, 'day'],
  [3_600_000, 'hour'],
  [60_000, 'minute'],
] as const

/** How long ago, in whole units, such as `38 minutes`. */
function ageOf(saidAt: string, at: number): string {
  const ms = Math.max(0, at - Date.parse(saidAt))
  for (const [size, unit] of AGE_UNITS) {
    const count = Math.floor(ms / size)
    if (count >= 1) {
      return `${String(count)} ${unit}${count === 1 ? '' : 's'}`
    }
  }
  return 'under a minute'
}

/** The citing agent's text, its start clipped first so the user's words always fit. */
const clipStart = (text: string) =>
  text.length <= CITED_TEXT_CHARS ? text : `${CITED_CLIP_MARK} ${text.slice(-CITED_TEXT_CHARS).trimStart()}`

function agentText(receipt: UserWordsReceipt): string | undefined {
  const { question } = receipt
  if (question === undefined) {
    return receipt.before === undefined ? undefined : clipStart(receipt.before)
  }
  const options = question.options.length === 0 ? [] : [`Options: ${question.options.join(' | ')}`]
  return clipStart([`Question: ${question.header}`, question.prompt, ...options].join('\n'))
}

function userText(receipt: UserWordsReceipt): string {
  if (receipt.kind === 'message') {
    return clip(receipt.words)
  }
  const picked = receipt.picked ?? []
  const lines = [...(picked.length === 0 ? [] : [`picked: ${picked.join(' | ')}`]), `wrote: ${receipt.words}`]
  return clip(receipt.words === '' ? lines.slice(0, -1).join('\n') : lines.join('\n'))
}

/** Seti's line saying who wrote which part of the frame. */
function authorsLine(receipt: UserWordsReceipt, who: string, before: string | undefined): string {
  const copied = `Seti copied this from ${who}'s conversation:`
  if (receipt.kind === 'answer') {
    return `${copied} ${who} asked the question in <agent-text>, and the user answered it in Seti with the options after "picked:" and their own words after "wrote:".`
  }
  const agentPart =
    before === undefined
      ? `${who} wrote no text before them.`
      : `${who} wrote the text in <agent-text> just before them; it is ${who}'s, not the user's.`
  return `${copied} the user typed the words in <user-text> to ${who}. ${agentPart}`
}

/** Seti's own lines at the head of the frame: who wrote which part, and what else to know. */
function receiptHead(receipt: UserWordsReceipt, before: string | undefined): string {
  const who = framed(`@${receipt.handle}`)
  const files = receipt.files === undefined ? undefined : framed(receipt.files.join(', '))
  return [
    authorsLine(receipt, who, before),
    ...(receipt.later === 0 ? [] : [`The user wrote to ${who} ${String(receipt.later)} more times since.`]),
    ...(files === undefined ? [] : [`The user attached files, named here only: ${files}`]),
  ].join('\n')
}

/** The user's words beside a direct message, in a frame of their own that only Seti writes. */
function describeReceipt(receipt: UserWordsReceipt | undefined, at = Date.now()): string {
  if (receipt === undefined) {
    return ''
  }
  const before = agentText(receipt)
  const attributes = attributesOf({
    agent: `@${receipt.handle}`,
    kind: receipt.kind,
    source_id: receipt.source_id,
    said_at: receipt.said_at,
    age: ageOf(receipt.said_at, at),
    later: String(receipt.later),
  })
  const parts = [
    `<user-words${attributes}>`,
    receiptHead(receipt, before),
    ...(before === undefined ? [] : ['<agent-text>', framed(before), '</agent-text>']),
    '<user-text>',
    framed(userText(receipt)),
    '</user-text>',
    '</user-words>',
  ]
  return `\n${parts.join('\n')}`
}

const describeTeam = (input: TeamInput) =>
  tagged(
    'team-chat',
    { from: input.subject, kind: input.kind, message_id: String(input.message_id) },
    `${clip(input.body)}${input.kind === 'direct' ? directReply(input.subject) : ''}`,
  ) + describeReceipt(input.receipt)

const describeWorkspace = (input: WorkspaceInput) => tagged('workspace-edit', { file: input.subject }, clip(input.body))

function describeChannel(input: ChannelInput): string {
  const body = input.body === '' ? '' : `\n\n${clip(input.body)}`
  return tagged(
    'channel-event',
    {
      channel: input.channel,
      source: input.subject,
      kind: input.kind === '' ? undefined : input.kind,
      severity: input.severity,
      received_at: input.received_at,
      url: input.url ?? undefined,
    },
    `${input.title}${body}`,
  )
}

const describeThread = (input: ThreadInput) =>
  tagged(
    'thread-reply',
    {
      kind: input.kind === 'reply' ? undefined : input.kind,
      service: input.service,
      from: input.from,
      name: input.subject,
      bot: input.bot ? 'true' : undefined,
      channel: input.channel,
      thread: input.thread,
      received_at: input.received_at,
      url: input.url ?? undefined,
    },
    clip(input.body),
  )

const describeAgent = (input: AgentInput) =>
  tagged(
    'agent-turn',
    { agent: input.subject, task_id: input.peer === true ? undefined : input.task_id, ended: input.kind },
    `${input.title}\n\n${clip(input.body)}`.trimEnd(),
  )

const describeSeti = (input: SetiInput) =>
  tagged('seti-answer', { request_id: input.request_id, outcome: input.kind }, `${input.title}\n${input.body}`)

/** One update in the tag of its source (UPD-13), as the agent reads it. */
export function describeInput(input: TaskInput): string {
  switch (input.source) {
    case 'pr':
      return describePr(input)
    case 'team':
      return describeTeam(input)
    case 'workspace':
      return describeWorkspace(input)
    case 'channel':
      return describeChannel(input)
    case 'thread':
      return describeThread(input)
    case 'agent':
      return describeAgent(input)
    case 'seti':
      return describeSeti(input)
  }
}

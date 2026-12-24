import {
  type AgentInput,
  type ChannelInput,
  type PrInput,
  type SetiInput,
  type TaskInput,
  type TeamInput,
  type ThreadInput,
  type WorkspaceInput,
} from '@seti/shared'
import { attributesOf, containFrames } from './frame-tags.js'
import { subtaskNote } from './subtask-prs.js'
import { describeReceipt, newSeal, type FrameContext } from './user-words-frame.js'

const BODY_CHARS = 6000

/** A frame whose attributes are escaped and whose body cannot close it or fake another frame. */
export function tagged(tag: string, attributes: Record<string, string | undefined>, body: string): string {
  return `<${tag}${attributesOf(attributes)}>\n${containFrames(body)}\n</${tag}>`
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

function describeTeam(input: TeamInput, context: FrameContext): string {
  const frame = tagged(
    'team-chat',
    { from: input.subject, kind: input.kind, message_id: String(input.message_id) },
    `${clip(input.body)}${input.kind === 'direct' ? directReply(input.subject) : ''}`,
  )
  const { receipt } = input
  return receipt === undefined
    ? frame
    : `${frame}\n${describeReceipt(receipt, context.seal, context.later.get(input.message_id))}`
}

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

/** One update in the tag of its source (UPD-13), as the agent reads it in one rendering. */
export function describeInput(input: TaskInput, context: FrameContext = { seal: newSeal(), later: new Map() }): string {
  switch (input.source) {
    case 'pr':
      return describePr(input)
    case 'team':
      return describeTeam(input, context)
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

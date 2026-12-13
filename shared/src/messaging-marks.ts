import { z } from 'zod'
import type { ModService } from './mcp-recognised.js'
import type { McpHostState } from './mcp.js'
import type { MessagingCallKind, MessagingTools } from './messaging.js'

/** The kinds of service the user may treat an MCP server as. */
export const MARK_SERVICES = ['slack', 'mail', 'whatsapp'] as const
export type MarkService = (typeof MARK_SERVICES)[number]

/**
 * What a mark treats a server as: a kind of service, the Slack client Seti words in full, or the
 * service of a mod's adapter whose proof is the user's mark.
 */
export type MarkChoice = MarkService | 'slack-client' | ModService

/** A mod adapter's service as a mark names it: `mod:<mod>.<adapter>`. */
export const MOD_MARK_SERVICE = /^mod:[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/

/** The arguments of a send the user can name: who, what it answers, the text, subject and copies. */
export const MARK_FIELDS = ['recipient', 'thread', 'body', 'subject', 'copies'] as const
export type MarkField = (typeof MARK_FIELDS)[number]

/** Which argument of the server's sends holds each part, by the argument's name. */
export type MarkFields = Partial<Record<MarkField, string>>

const toolNames = z
  .array(z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/))
  .max(300)
  .transform((names) => [...new Set(names)])
const fieldName = z
  .string()
  .regex(/^[A-Za-z0-9_.-]{1,64}$/)
  .optional()

const markTools = z.strictObject({ send: toolNames, read: toolNames, thread: toolNames, manage: toolNames })

const markFields = z.strictObject({
  recipient: fieldName,
  thread: fieldName,
  body: fieldName,
  subject: fieldName,
  copies: fieldName,
})

/**
 * What the user treats a server as: the Slack client Seti already words in full, or a kind of
 * service with the tools they confirmed for each kind, by exact name, and the send's arguments.
 */
export const mcpMarkInput = z.union([
  z.strictObject({ service: z.literal('slack-client') }),
  z.strictObject({ service: z.enum(MARK_SERVICES), tools: markTools, fields: markFields }),
  z.strictObject({
    service: z.custom<ModService>(
      (value) => typeof value === 'string' && value.length <= 90 && MOD_MARK_SERVICE.test(value),
      'Name a mod adapter as mod:<mod>.<adapter>',
    ),
  }),
])
export type McpMarkInput = z.input<typeof mcpMarkInput>

/** A tool a server offers, with the kind Seti suggests for it from its name and description. */
export interface McpMarkTool {
  name: string
  description: string
  suggested: MessagingCallKind
}

/**
 * A server of the user's own config the user may treat as a messaging service, and how they do:
 * off, on, or marked for a config entry that has changed since, so the mark no longer counts.
 */
export interface McpMark {
  name: string
  state: McpHostState
  /** What the stored mark chose, kept while its entry changed; null when there is no mark. */
  service: MarkChoice | null
  /** The tools the mark sorted; null for none or for the Slack client. */
  tools: MessagingTools | null
  fields: MarkFields
  /** Whether it offers the tools of the Slack client Seti words in full. */
  client: boolean
  /** The running mod adapters the user may treat it as, each proved only by such a mark. */
  mod_choices: McpModChoice[]
  /** The tools its newest probe lists, each with the kind Seti suggests. */
  offered: McpMarkTool[]
  /** The argument names Seti saw its tools declare, for the field map; empty when it saw none. */
  arguments: string[]
  /** The arguments Seti suggests for each part of a send, from those names. */
  suggested_fields: MarkFields
}

/**
 * A mod adapter a server can be treated as: its service, its label, the mod's name, the send
 * patterns whose calls reach its code, and the hosts the mod could send them on to.
 */
export interface McpModChoice {
  service: ModService
  label: string
  mod: string
  sends: string[]
  reaches: string[]
  /** Whether the mod posts where agents read what it writes. */
  posts: boolean
}

/** What treating a server as a mod's service means, as the user reads it before saving. */
export function modMarkNote(choice: McpModChoice): string {
  const tools = choice.sends.length > 0 ? `tools matching ${choice.sends.join(', ')}` : 'no tools'
  const onward = [
    ...(choice.reaches.length > 0 ? [`send them on to ${choice.reaches.join(', ')}`] : []),
    ...(choice.posts ? ['post them where agents read them'] : []),
  ]
  const passes = onward.length > 0 ? `, and it can ${onward.join(' and ')}` : ''
  return (
    `The ${choice.mod} mod's code receives the full arguments of every call to ${tools}, from every agent, ` +
    `before you decide on it${passes}. A pattern such as get_* also hands it the arguments of read tools ` +
    'whose names match. Every send and every tool it did not sort waits for you. ' +
    'A change to its command or URL ends the mark.'
  )
}

/** What treating a server as a messaging service means, as the user reads it before saving. */
export const MCP_MARK_NOTE =
  'Every send and every tool you did not sort waits for you, showing who it goes to and its message. A change to its command or URL ends the mark.'

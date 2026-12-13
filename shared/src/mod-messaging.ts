import { z } from 'zod'
import { localName, title } from './mod-names.js'
import { modHost } from './mod-scopes.js'

/** The thread services whose sends a mod adapter may follow, by the rule user marks follow. */
export const MOD_THREAD_SERVICES = ['slack', 'whatsapp'] as const

const toolPattern = z.string().regex(/^[A-Za-z0-9_.*-]{1,128}$/, 'A tool pattern is a tool name, with * for any run')

const toolPatterns = z.array(toolPattern).max(100).default([])

/** The fewest characters besides `*` a send pattern with a wildcard names. */
export const MOD_SEND_PATTERN_LITERAL = 4

/**
 * Send patterns, whose calls' arguments reach the mod's code: an exact tool name, or one with `*`
 * that still names at least MOD_SEND_PATTERN_LITERAL other characters, so `*` alone is refused.
 */
const sendPatterns = z
  .array(
    toolPattern.refine(
      (pattern) => !pattern.includes('*') || pattern.replaceAll('*', '').length >= MOD_SEND_PATTERN_LITERAL,
      `A send pattern with * names at least ${String(MOD_SEND_PATTERN_LITERAL)} other characters, such as post_*`,
    ),
  )
  .max(100)
  .default([])

/**
 * What proves a server is a mod adapter's service: a remote server at one of these hosts, each
 * within the mod's messaging.adapter grant, or a server the user treats as it. Never a name, and
 * never a program on the host.
 */
const proof = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('remote'), hosts: z.array(modHost).min(1).max(20) }),
  z.strictObject({ kind: z.literal('marked') }),
])

/** One messaging service a mod reads: its proof and its tools, as data Seti reads before any code. */
export const modMessagingAdapter = z.strictObject({
  id: localName,
  label: title,
  proof,
  /** The service whose threads its sends start, followed only where the call itself names them. */
  threads: z.enum(MOD_THREAD_SERVICES).nullable().default(null),
  tools: z
    .strictObject({ send: sendPatterns, read: toolPatterns, thread: toolPatterns, manage: toolPatterns })
    .default({ send: [], read: [], thread: [], manage: [] }),
})
export type ModMessagingAdapter = z.output<typeof modMessagingAdapter>

const value = z.string().max(100_000)

/**
 * What a mod's reading of a send returns: each part the value of an argument of the call, which
 * Seti checks before it shows any of them; null for a call the mod cannot read.
 */
export const modSendReading = z
  .strictObject({
    recipient: value.nullable().default(null),
    copies: z.array(value).max(50).default([]),
    thread: value.nullable().default(null),
    subject: value.nullable().default(null),
    message: value.nullable().default(null),
  })
  .nullable()
export type ModSendReading = z.output<typeof modSendReading>
export type ModSendReadingInput = z.input<typeof modSendReading>

/** A call as a mod's reading gets it: the tool's own name and the arguments, frozen. */
export interface ModMessagingCall {
  tool: string
  input: Readonly<Record<string, unknown>>
}

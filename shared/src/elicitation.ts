import { z } from 'zod'
import type { ToolCall } from './events.js'

/** The longest server question Seti shows; the rest is cut, since the text is the server's own. */
export const ELICIT_MESSAGE_MAX = 2000

const clamp = (max: number) => (text: string) => (text.length > max ? `${text.slice(0, max - 3)}...` : text)

/**
 * A question an MCP server asks its client during one of the agent's calls (MCP
 * `elicitation/create`), as the agent's runtime or Seti's host relay hands it on. `calls` are the
 * agent's calls of that server still running when it asked, by the runtime's call id.
 */
export const mcpElicitation = z.object({
  server: z.string().trim().min(1).max(200),
  message: z.string().max(100_000).transform(clamp(ELICIT_MESSAGE_MAX)),
  mode: z.enum(['form', 'url']).default('form'),
  url: z.string().max(2000).optional(),
  schema: z.record(z.string(), z.unknown()).nullable().default(null),
  calls: z
    .array(z.object({ id: z.string().max(200), tool: z.string().max(300) }))
    .max(50)
    .default([]),
})
export type McpElicitation = z.input<typeof mcpElicitation>
export type McpElicitationAsk = z.output<typeof mcpElicitation>

/** A value Seti returns for one field the server asked for. */
export type ElicitValue = string | number | boolean | string[]

/** Seti's answer to the server, and one sentence for the agent beside its call's result. */
export interface ElicitAnswer {
  action: 'accept' | 'decline' | 'cancel'
  content?: Record<string, ElicitValue>
  note?: string
}

/** The neutral call a runtime hands Seti for a server's question, decided like any ask. */
export const elicitationCall = (elicit: McpElicitation): ToolCall => ({
  callId: `elicitation:${elicit.server}`,
  kind: 'other',
  name: 'McpElicitation',
  input: {},
  elicit,
})

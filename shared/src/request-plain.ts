import { z } from 'zod'
import { orDefault, type ResponseSchema } from './lenient.js'

/** One write a request's command makes, in plain words. */
export interface PlainAction {
  /** What it does, named by Seti from the parsed command: "Merge acme/web#582 by squash". */
  text: string
  /** The PR's title as GitHub gives it, or the title the command itself sets; null with none. */
  title: string | null
  /** Whether the title is the agent's own words from the command rather than GitHub's. */
  quoted: boolean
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
  /** Whether a notification may answer it with Yes and No, or Send and No for a message. */
  quick: boolean
  /** For a message send, the text it posts as people will read it; null for a command. */
  message: string | null
}

const plainActionSchema = z.object({
  text: z.string(),
  title: orDefault('title', z.string().nullable(), null),
  quoted: orDefault('quoted', z.boolean(), false),
}) satisfies ResponseSchema<PlainAction>

export const requestPlainSchema = z.object({
  actions: z.array(plainActionSchema).min(1),
  note: orDefault('note', z.string().nullable(), null),
  warn: orDefault('warn', z.boolean(), false),
  quick: orDefault('quick', z.boolean(), false),
  message: orDefault('message', z.string().nullable(), null),
}) satisfies ResponseSchema<RequestPlain>

/** One action as a line: its text, then GitHub's title or the agent's quoted one. */
export function plainLine(action: PlainAction): string {
  if (action.title === null) {
    return action.text
  }
  return action.quoted ? `${action.text}: "${action.title}"` : `${action.text}: ${action.title}`
}

/** Every action as one sentence after "Asks to", for a reason line or a spoken announcement. */
export function plainAsk(plain: RequestPlain): string {
  const lines = plain.actions.map((action) => {
    const line = plainLine(action)
    return `${line.charAt(0).toLowerCase()}${line.slice(1)}`
  })
  return lines.join(', then ')
}

/** The answers a request with plain words offers for Allow once and Deny: Yes or Send, and No. */
export function answerWords(plain: RequestPlain | null): { allow: string; deny: string } {
  if (plain === null) {
    return { allow: 'Allow', deny: 'Deny' }
  }
  return { allow: plain.message === null ? 'Yes' : 'Send', deny: 'No' }
}

/** What the call as written is called under the plain words: a command, or a send's details. */
export const writtenLabel = (plain: RequestPlain) => (plain.message === null ? 'Command' : 'Details')

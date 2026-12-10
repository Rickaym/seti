import type { RequestPlain } from '@seti/shared'
import { plainMcp } from './plain-mcp.js'
import { shownMessage } from './plain-message.js'
import { SLACK_CLIENT_TOOLS, slackClientTool } from './plain-slack-client.js'

/** The argument a send's message goes in. */
const MESSAGE = 'text'

const quoted = (key: string) => `"${key}"`

/** Names as `"a"`, `"a" or "b"`, `"a", "b" or "c"`. */
function either(keys: readonly string[]): string {
  const names = keys.map(quoted)
  const last = names.pop() ?? ''
  return names.length === 0 ? last : `${names.join(', ')} or ${last}`
}

/** What a client call names that its tool does not define, and the one holding a lost message. */
export interface Misfit {
  /** The sentence for the user and the agent: "This tool has no "payload" argument; ...". */
  words: string
  /** The undefined argument that holds the message a send leaves out of `text`; else null. */
  stray: string | null
}

const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

/**
 * The arguments a call of a slack-mcp-server tool gives that the tool does not define; null when
 * it gives none, or the tool is not one Seti knows. A send without `text` whose undefined
 * argument holds text names `text` as where the message goes.
 */
export function slackClientMisfit(tool: string, input: Record<string, unknown>): Misfit | null {
  const name = slackClientTool(tool)
  const spec = name === undefined ? undefined : SLACK_CLIENT_TOOLS[name]
  if (spec === undefined) {
    return null
  }
  const defined = new Set([...Object.keys(spec.keys), ...spec.unworded])
  const unknown = Object.keys(input).filter((key) => !defined.has(key))
  if (unknown.length === 0) {
    return null
  }
  const lost = spec.kind === 'send' && !filled(input[MESSAGE])
  const stray = lost ? (unknown.find((key) => filled(input[key])) ?? null) : null
  const has = `This tool has no ${either(unknown)} argument`
  return { words: stray === null ? has : `${has}; its message goes in ${quoted(MESSAGE)}`, stray }
}

/**
 * A client call with an argument its tool does not define, in the generic form (PERM-23) led by a
 * caution that names it, the text a lost message holds quoted, and the same words as the note a
 * deny sends; null for a call with none. The call itself stays as the agent made it.
 */
export function misfitPlain(tool: string, input: Record<string, unknown>): RequestPlain | null {
  const misfit = slackClientMisfit(tool, input)
  if (misfit === null) {
    return null
  }
  const { stray } = misfit
  const rest = stray === null ? input : Object.fromEntries(Object.entries(input).filter(([key]) => key !== stray))
  const base = plainMcp(tool, rest)
  if (base === null) {
    return null
  }
  const value = stray === null ? undefined : input[stray]
  const lost = filled(value) ? shownMessage(value) : null
  const notes = [misfit.words, base.note, lost?.hid === true ? 'Hidden characters removed here' : null]
  return {
    ...base,
    note: notes.filter((note) => note !== null).join('. '),
    warn: true,
    quick: false,
    message: lost?.text ?? base.message,
    denyNote: `${misfit.words}.`,
  }
}

import { clip, oneLine } from '@seti/shared'
import { messagingService } from './mcp-identity.js'
import { messagingAdapter } from './messaging/registry.js'
import { INPUT_CHARS } from './permission-edits.js'
import { TOO_LONG, tooLong } from './policy/command-size.js'
import { redactSecrets, scrubInput, scrubValue } from './scrub.js'

/** What the runtime says of why it asks: its reason, and a path outside the agent's folders. */
interface AskOptions {
  decisionReason?: string
  blockedPath?: string
}

/** A call's input as a request shows it: secrets redacted, cut to a size the page can show. */
export function inputText(input: Record<string, unknown>): string {
  return clip(JSON.stringify(scrubValue(input), null, 2), INPUT_CHARS)
}

/** A text cut in the middle to at most `max` characters, saying so, with its start and end kept. */
export function cutMiddle(text: string, max: number): string {
  if (text.length <= max) {
    return text
  }
  const note = (left: number) => ` [Seti cut ${String(left)} characters] `
  const room = max - note(text.length).length
  const start = Math.ceil(room / 2)
  const end = room - start
  return `${text.slice(0, start)}${note(text.length - room)}${text.slice(text.length - end)}`
}

/** A call's input as its saved record keeps it: secrets hidden, a long one cut in the middle. */
export const recordedInput = (input: Record<string, unknown>): string =>
  cutMiddle(JSON.stringify(scrubInput(input), null, 2), INPUT_CHARS)

const SUMMARY_CHARS = 300

const firstText = (input: Record<string, unknown>, keys: readonly string[]) =>
  keys.map((key) => input[key]).find((value): value is string => typeof value === 'string' && value.trim() !== '')

const SUMMARY_KEYS = ['command', 'file_path', 'notebook_path', 'url', 'query', 'path', 'pattern', 'description']
const MESSAGE_KEYS = ['text', 'message', 'body', 'content', 'subject']

/**
 * One line of what the call does, such as its command, file or URL, else its first text field. A
 * send on a server Seti knows as a messaging service reads as its adapter words it, such as a
 * Slack send naming where it goes by name when Seti knows it, else saying the name is not known.
 */
export async function summarize(tool: string, input: Record<string, unknown>, cut = clip): Promise<string> {
  if (tool === 'ExitPlanMode') {
    return 'Approve the plan and start on it'
  }
  const text = firstText(input, [...SUMMARY_KEYS, ...MESSAGE_KEYS, ...Object.keys(input)]) ?? ''
  const [, server = ''] = tool.split('__')
  const service = tool.startsWith('mcp__') ? await messagingService(server) : null
  const shown = (await messagingAdapter(service)?.summary(tool, input)) ?? text
  return cut(redactSecrets(oneLine(shown)), SUMMARY_CHARS)
}

const DESCRIPTION_CHARS = 200

/**
 * What the agent says a shell call is for, as one line of plain text: a Bash call's description,
 * or the one its runtime gave; null when it says nothing.
 */
export function describe(ask: { tool: string; input: Record<string, unknown>; description?: string }): string | null {
  const given = ask.tool === 'Bash' ? ask.input.description : undefined
  const text = ask.description ?? (typeof given === 'string' ? given : '')
  const line = redactSecrets(
    text
      .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
  return line === '' ? null : clip(line, DESCRIPTION_CHARS)
}

/**
 * Why Claude Code asked, in its own words, never the agent's: its description of the call, which
 * Claude Code also hands on, is left out. A command too long for Seti to read says so instead.
 */
export function reasonOf(options: AskOptions, input: Record<string, unknown>): string | null {
  if (typeof input.command === 'string' && tooLong(input.command)) {
    return TOO_LONG
  }
  const given = options.decisionReason?.trim() ?? ''
  const reason = given === '' || given === input.description ? null : given
  const blocked = options.blockedPath === undefined ? '' : `Path: ${options.blockedPath}`
  const text = [reason ?? '', blocked].filter((part) => part !== '').join('. ')
  return text === '' ? null : redactSecrets(text)
}

/**
 * A denial of a call a rule holds for the user, telling the agent so: no permission rule lets it
 * through, so it asks the user or waits for their answer. Any other denial is left as it is.
 */
export function heldDenial<T extends { behavior: string; message?: string }>(
  request: { kind: string; caution: string | null; tool_name: string },
  result: T,
): T {
  const asked = request.caution === 'ask_rule' ? 'An Ask rule holds this call for the user to answer each time' : null
  const holds =
    request.kind === 'review'
      ? `The user's review rule holds every ${request.tool_name} call for them to check first`
      : asked
  if (result.behavior !== 'deny' || holds === null) {
    return result
  }
  const held = `${holds}, so no permission rule lets it through: ask the user, or wait for their answer.`
  return { ...result, message: [result.message ?? '', held].filter((part) => part !== '').join(' ') }
}

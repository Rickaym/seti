import {
  agentTexts,
  clipMarkdownLine,
  eventsOf,
  noticeBlocks,
  oneLineNodes,
  parseInline,
  type InlineNode,
  type MessageRow,
  type NoticeBlock,
  rowEvents,
} from '@seti/shared'
import { messages } from './db.js'
import { redactSecrets } from './scrub.js'

const LINE_CHARS = 120
/** Enough of the transcript's tail to reach a turn's result and the text before its tool calls. */
const TURN_SCAN = 40

/** The block's first line as inline nodes: up to its first break, or a list's first item. */
function firstNodes(block: NoticeBlock): InlineNode[] {
  const nodes = block.type === 'list' ? (block.items[0] ?? []) : oneLineNodes([block])
  const end = nodes.findIndex((node) => node.type === 'break')
  return end === -1 ? nodes : nodes.slice(0, end)
}

/**
 * The first line of text as Markdown, without its heading, quote or list marks, credentials
 * redacted, cut to a short line by what it shows so no mark is left open.
 */
export function firstLine(text: string): string {
  const line = noticeBlocks(text)
    .map((block) => clipMarkdownLine(firstNodes(block), Number.POSITIVE_INFINITY).trim())
    .find((each) => each !== '')
  return line === undefined ? '' : clipMarkdownLine(parseInline(redactSecrets(line)), LINE_CHARS)
}

/** The text the turn's last result reports, or '' without one. */
function resultText(turn: readonly MessageRow[]): string {
  const ends = turn.flatMap((row) => eventsOf(rowEvents(row), 'turn.ended'))
  return ends.at(-1)?.result ?? ''
}

/** The text the agent itself wrote during the turn, oldest first. */
const spokenTexts = (turn: readonly MessageRow[]): string[] => turn.flatMap((row) => agentTexts(rowEvents(row)))

/**
 * The first line of what the turn since the last prompt ended with: its result, else the last
 * text the agent wrote; null when it wrote nothing.
 */
function closingLineOf(rows: readonly MessageRow[]): string | null {
  const turn = rows.slice(rows.findLastIndex((row) => row.kind === 'prompt') + 1)
  const said = [resultText(turn), ...spokenTexts(turn).toReversed()].map(firstLine).find((line) => line !== '')
  return said ?? null
}

/** The closing line of the task's latest turn, read from the tail of its transcript. */
export async function closingLine(taskId: string): Promise<string | null> {
  return closingLineOf((await messages.page(taskId, TURN_SCAN)).messages)
}

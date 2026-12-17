import { isRecord } from '@seti/shared'
import { promptText } from './session-history.js'

type Line = Record<string, unknown> & { type: string }
type Block = Record<string, unknown>

/** The keys of `value` that `keys` names, so a record keeps nothing else. */
const picked = (value: Block, keys: readonly string[]): Block =>
  Object.fromEntries(keys.filter((key) => Object.hasOwn(value, key)).map((key) => [key, value[key]]))

/** The blocks of a message's content; null for text content. */
const blocksOf = (content: unknown): Block[] | null => (Array.isArray(content) ? content.filter(isRecord) : null)

const textBlocks = (blocks: readonly Block[]): Block[] =>
  blocks.filter((block) => block.type === 'text').map((block) => picked(block, ['type', 'text']))

/** The text of text blocks, joined as the chat joins them. */
const textOf = (blocks: readonly Block[]): string =>
  blocks.map((block) => (typeof block.text === 'string' ? block.text : '')).join('\n')

/** Whether the chat shows this prompt text as the model reads it: no tag it hides or rewrites. */
const shownWhole = (text: string): boolean => text.trim() !== '' && promptText(text) === text.trim()

/** A prompt the chat shows whole: text, or its text blocks; null for anything else. */
function shownPrompt(content: unknown): unknown {
  if (typeof content === 'string') {
    return shownWhole(content) ? content : null
  }
  const texts = textBlocks(blocksOf(content) ?? [])
  return texts.length > 0 && shownWhole(textOf(texts)) ? texts : null
}

/** A tool result as the chat shows it: its id, error mark and text; images and the rest stay. */
function toolResult(block: Block): Block {
  const result = picked(block, ['type', 'tool_use_id', 'is_error'])
  const content = blocksOf(block.content)
  if (content !== null) {
    return { ...result, content: textBlocks(content) }
  }
  return block.content === undefined ? result : { ...result, content: block.content }
}

/** The keys each block an assistant message keeps may have. */
const ASSISTANT_BLOCKS: Record<string, readonly string[]> = {
  text: ['type', 'text'],
  tool_use: ['type', 'id', 'name', 'input'],
  thinking: ['type', 'thinking', 'signature'],
  redacted_thinking: ['type', 'data'],
}

/** The content of a user or assistant message the file keeps, or null when it keeps none of it. */
function keptContent(type: string, content: unknown): unknown {
  const blocks = blocksOf(content)
  if (type === 'assistant') {
    if (blocks === null) {
      return typeof content === 'string' && content.trim() !== '' ? content : null
    }
    const kept = blocks.flatMap((block) => {
      const keys = typeof block.type === 'string' ? ASSISTANT_BLOCKS[block.type] : undefined
      return keys === undefined ? [] : [picked(block, keys)]
    })
    return kept.length === 0 ? null : kept
  }
  if (blocks?.some((block) => block.type === 'tool_result') === true) {
    return blocks.filter((block) => block.type === 'tool_result').map(toolResult)
  }
  return shownPrompt(content)
}

const MESSAGE_KEYS = {
  user: ['role', 'content'],
  assistant: ['role', 'content', 'id', 'type', 'model', 'stop_reason', 'stop_sequence', 'usage'],
} as const

const USAGE_KEYS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']

function keptMessage(type: 'user' | 'assistant', message: Block, content: unknown): Block {
  const out = picked({ ...message, content }, MESSAGE_KEYS[type])
  return isRecord(out.usage) ? { ...out, usage: picked(out.usage, USAGE_KEYS) } : out
}

/** Whether the line is one Claude Code and Seti keep out of the chat while the model reads it. */
const hiddenFlag = (line: Line) =>
  line.isMeta === true || (line.isVisibleInTranscriptOnly === true && line.isCompactSummary !== true)

/**
 * The line cut to what resume needs and Seti's chat shows: meta lines, tag-led bookkeeping such
 * as slash command output and system reminders, text beside tool results, images and documents
 * stay behind, and each block keeps only its own keys. A compaction summary stays: resume needs
 * it, and the chat shows it as a message. Assistant reasoning stays too, though the chat hides
 * it: the API signs it and needs it to continue a turn, so it reaches the model only as the
 * model wrote it.
 */
export function shownLine<T extends Line>(line: T): T | null {
  if (hiddenFlag(line)) {
    return null
  }
  if (line.type === 'attachment') {
    const attachment = isRecord(line.attachment) ? line.attachment : {}
    const prompt = shownPrompt(attachment.prompt)
    return prompt === null ? null : { ...line, attachment: { ...attachment, prompt } }
  }
  if (line.type !== 'user' && line.type !== 'assistant') {
    return line
  }
  const message = isRecord(line.message) ? line.message : {}
  const content = keptContent(line.type, message.content)
  return content === null ? null : { ...line, message: keptMessage(line.type, message, content) }
}

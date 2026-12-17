import { isRecord } from '@seti/shared'
import { promptText } from './session-history.js'

type Line = Record<string, unknown> & { type: string }

/** The blocks of a message's content; null for text content. */
const blocksOf = (content: unknown): Record<string, unknown>[] | null =>
  Array.isArray(content) ? content.filter(isRecord) : null

/** The text of text blocks, joined as the chat joins them. */
const textOf = (blocks: readonly Record<string, unknown>[]): string =>
  blocks.map((block) => (typeof block.text === 'string' ? block.text : '')).join('\n')

/** Whether the chat shows this prompt text as the model reads it: no tag it hides or rewrites. */
const shownWhole = (text: string): boolean => text.trim() !== '' && promptText(text) === text.trim()

/** A prompt the chat shows whole: text, or text blocks only; null for anything else. */
function shownPrompt(content: unknown): unknown {
  if (typeof content === 'string') {
    return shownWhole(content) ? content : null
  }
  const blocks = blocksOf(content) ?? []
  const texts = blocks.filter((block) => block.type === 'text')
  return texts.length > 0 && shownWhole(textOf(texts)) ? texts : null
}

/** The content of a user or assistant message the chat shows, or null when it shows none of it. */
function shownContent(type: string, content: unknown): unknown {
  const blocks = blocksOf(content)
  if (type === 'assistant') {
    if (blocks === null) {
      return typeof content === 'string' && content.trim() !== '' ? content : null
    }
    const kept = blocks.filter((block) => block.type === 'text' || block.type === 'tool_use')
    return kept.length === 0 ? null : kept
  }
  if (blocks?.some((block) => block.type === 'tool_result') === true) {
    return blocks.filter((block) => block.type === 'tool_result')
  }
  return shownPrompt(content)
}

/** Whether the line is one Claude Code and Seti keep out of the chat while the model reads it. */
const hiddenFlag = (line: Line) =>
  line.isMeta === true || (line.isVisibleInTranscriptOnly === true && line.isCompactSummary !== true)

/**
 * The line cut to what Seti's chat shows of it, or null when the chat would show none of it, so
 * a moved agent's model reads nothing its user cannot see in the moved chat. Thinking, images,
 * documents and other blocks leave the message; meta lines, tag-led bookkeeping such as slash
 * command output and system reminders, and text beside tool results stay behind. A compaction
 * summary stays: resume needs it, and the chat shows it as a message.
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
  const content = shownContent(line.type, message.content)
  return content === null ? null : { ...line, message: { ...message, content } }
}

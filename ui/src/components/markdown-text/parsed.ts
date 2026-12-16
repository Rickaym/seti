import { clipBlocks, clipInline, noticeBlocks, oneLineNodes, type InlineNode, type NoticeBlock } from '@seti/shared'
import { shownText } from './shown-nodes'

/** The most a body renders; its clamp shows far less, so long text costs nothing more. */
const BODY_MAX = 600
/** The most a line renders unless it asks for less; a line never shows this much. */
const LINE_MAX = 400
/** Parsed texts kept, so lists that render again as the user types parse nothing twice. */
const KEPT = 500

const lines = new Map<string, InlineNode[]>()
const bodies = new Map<string, NoticeBlock[]>()

function remembered<T>(cache: Map<string, T>, key: string, make: () => T): T {
  const found = cache.get(key)
  if (found !== undefined) {
    return found
  }
  const made = make()
  cache.set(key, made)
  if (cache.size > KEPT) {
    cache.delete(cache.keys().next().value ?? key)
  }
  return made
}

/** Text as one line of inline nodes, block marks dropped, cut to `max` shown characters. */
export const lineNodes = (text: string, max = LINE_MAX): InlineNode[] =>
  remembered(lines, `${String(max)}:${text}`, () => {
    const { nodes, clipped } = clipInline(oneLineNodes(noticeBlocks(text)), max - 1)
    return clipped ? [...nodes, { type: 'text', text: '\u2026', raw: '\u2026' }] : nodes
  })

/** Text as plain words on one line, its marks gone: for a tooltip, an aria label or a canvas. */
export const plainLine = (text: string): string => shownText(lineNodes(text, Number.POSITIVE_INFINITY))

/** Text as blocks: headings, lists, code blocks and paragraphs, cut to `max` shown characters. */
export const bodyBlocks = (text: string, max = BODY_MAX): NoticeBlock[] =>
  remembered(bodies, `${String(max)}:${text}`, () => clipBlocks(noticeBlocks(text), max))

import { cutBefore } from './clip.js'
import { plainOf, type InlineNode } from './notice-inline.js'
import { noticeBlocks, type NoticeBlock } from './notice-markdown.js'
import { oneLine } from './one-line.js'

const ELLIPSIS = '\u2026'
const BULLET = '\u2022'

const itemMark = (start: number | null, index: number) => (start === null ? BULLET : `${String(start + index)}.`)

function blockPlain(block: NoticeBlock): string {
  if (block.type === 'code') {
    return block.text
  }
  if (block.type === 'list') {
    return block.items.map((item, index) => `${itemMark(block.start, index)} ${plainOf(item, '\n')}`).join('\n')
  }
  return plainOf(block.children, '\n')
}

/**
 * A notice's Markdown as plain text, for what the operating system draws, such as a push: marks
 * dropped, a link as its text, a list item on its own line after a bullet.
 */
export function stripMarkdown(text: string): string {
  return noticeBlocks(text).map(blockPlain).join('\n')
}

/** Every block on one line: breaks and blocks as spaces, list items apart by semicolons. */
export function oneLineNodes(blocks: readonly NoticeBlock[]): InlineNode[] {
  const space: InlineNode = { type: 'text', text: ' ', raw: ' ' }
  const flat = (nodes: readonly InlineNode[]): InlineNode[] =>
    nodes.map((node) => (node.type === 'break' ? space : node))
  return blocks.flatMap((block, index): InlineNode[] => {
    const gap = index === 0 ? [] : [space]
    const code = block.type === 'code' ? oneLine(block.text) : ''
    if (block.type === 'code') {
      return code === '' ? [] : [...gap, { type: 'code', text: code }]
    }
    if (block.type === 'list') {
      const semi: InlineNode = { type: 'text', text: '; ', raw: '; ' }
      return [...gap, ...block.items.flatMap((item, at) => (at === 0 ? flat(item) : [semi, ...flat(item)]))]
    }
    return [...gap, ...flat(block.children)]
  })
}

const sizeOf = (nodes: readonly InlineNode[]): number =>
  nodes.reduce((sum, node) => {
    if (node.type === 'text' || node.type === 'code') {
      return sum + node.text.length
    }
    return sum + (node.type === 'break' ? 1 : sizeOf(node.children))
  }, 0)

const ESCAPED = /[\\`*_[\]<>~!#|]/g

/** One node cut to `room` shown characters; null when nothing of it is left. */
function clipNode(node: InlineNode, room: number): InlineNode | null {
  if (node.type === 'break') {
    return null
  }
  if (node.type === 'text' || node.type === 'code') {
    const text = node.text.slice(0, cutBefore(node.text, room)).trimEnd()
    if (text === '') {
      return null
    }
    return node.type === 'code'
      ? { type: 'code', text }
      : { type: 'text', text, raw: node.raw === node.text ? text : text.replace(ESCAPED, '\\$&') }
  }
  const children = clipInline(node.children, room).nodes
  return children.length === 0 ? null : { ...node, children }
}

/** The nodes without the spaces they end in, so a mark written after them still closes. */
function trimTail(nodes: readonly InlineNode[]): InlineNode[] {
  const last = nodes.at(-1)
  const rest = nodes.slice(0, -1)
  if (last === undefined || last.type === 'code') {
    return [...nodes]
  }
  if (last.type === 'break') {
    return trimTail(rest)
  }
  if (last.type !== 'text') {
    const children = trimTail(last.children)
    return children.length === 0 ? trimTail(rest) : [...rest, { ...last, children }]
  }
  const text = last.text.trimEnd()
  if (text === '') {
    return trimTail(rest)
  }
  return [...rest, { type: 'text', text, raw: last.raw === last.text ? text : last.raw.trimEnd() }]
}

/** Inline nodes cut to `max` shown characters; no mark is left open. */
export function clipInline(nodes: readonly InlineNode[], max: number): { nodes: InlineNode[]; clipped: boolean } {
  const kept: InlineNode[] = []
  let used = 0
  for (const node of nodes) {
    const size = sizeOf([node])
    if (used + size > max) {
      const cut = clipNode(node, max - used)
      return { nodes: trimTail(cut === null ? kept : [...kept, cut]), clipped: true }
    }
    kept.push(node)
    used += size
  }
  return { nodes: kept, clipped: false }
}

function blockSize(block: NoticeBlock): number {
  if (block.type === 'code') {
    return block.text.length
  }
  return block.type === 'list' ? block.items.reduce((sum, item) => sum + sizeOf(item) + 1, 0) : sizeOf(block.children)
}

const ellipsis: InlineNode = { type: 'text', text: ELLIPSIS, raw: ELLIPSIS }

function clipBlock(block: NoticeBlock, room: number): NoticeBlock | null {
  if (block.type === 'code') {
    const text = block.text.slice(0, cutBefore(block.text, room)).trimEnd()
    return text === '' ? null : { type: 'code', text: `${text}${ELLIPSIS}` }
  }
  if (block.type !== 'list') {
    const { nodes } = clipInline(block.children, room)
    return nodes.length === 0 ? null : { ...block, children: [...nodes, ellipsis] }
  }
  const items: InlineNode[][] = []
  let left = room
  for (const item of block.items) {
    const { nodes, clipped } = clipInline(item, left)
    if (nodes.length > 0) {
      items.push(clipped ? [...nodes, ellipsis] : nodes)
    }
    left -= sizeOf(item) + 1
    if (clipped || left <= 0) {
      break
    }
  }
  return items.length === 0 ? null : { ...block, items }
}

/** Blocks cut to about `max` shown characters: the rendered text is cut, never the source. */
export function clipBlocks(blocks: readonly NoticeBlock[], max: number): NoticeBlock[] {
  const kept: NoticeBlock[] = []
  let used = 0
  for (const block of blocks) {
    const size = blockSize(block)
    if (used + size > max) {
      const cut = clipBlock(block, max - used)
      return cut === null ? kept : [...kept, cut]
    }
    kept.push(block)
    used += size + 1
  }
  return kept
}

function codeMarkdown(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const ticks = '`'.repeat(longest + 1)
  const spaced = text.startsWith(' ') && text.endsWith(' ') && text.trim() !== ''
  const pad = text.startsWith('`') || text.endsWith('`') || spaced ? ' ' : ''
  return `${ticks}${pad}${text}${pad}${ticks}`
}

/** Inline nodes written back as Markdown, each text as its source and each mark as it was written. */
export function inlineMarkdown(nodes: readonly InlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return node.raw
        case 'code':
          return codeMarkdown(node.text)
        case 'break':
          return '\n'
        case 'link': {
          const label = inlineMarkdown(node.children)
          const dest = /[\s()<>]/.test(node.dest) ? `<${node.dest}>` : node.dest
          return label === node.dest ? dest : `[${label}](${dest})`
        }
        case 'strong':
        case 'em':
        case 'del':
          return `${node.mark}${inlineMarkdown(node.children)}${node.mark}`
      }
    })
    .join('')
}

/** A line of Markdown cut to `max` shown characters, kept as Markdown with every mark closed. */
export function clipMarkdownLine(nodes: readonly InlineNode[], max: number): string {
  const { nodes: kept, clipped } = clipInline(nodes, max - 1)
  return `${inlineMarkdown(kept)}${clipped ? ELLIPSIS : ''}`
}

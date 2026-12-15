import type { InlineNode } from '@seti/shared'

/** A run of shown text and whether a search match covers it. */
export interface Piece {
  text: string
  hit: boolean
}

/** Inline Markdown ready to draw: each text and code split where search matches start and end. */
export type ShownNode =
  | { type: 'text' | 'code'; pieces: Piece[] }
  | { type: 'strong' | 'em' | 'del'; children: ShownNode[] }
  | { type: 'link'; href: string | null; children: ShownNode[] }
  | { type: 'break' }

/** Start and end offsets in the shown text. */
type Range = readonly [number, number]

/** The text the nodes show, a break as one space. */
export function shownText(nodes: readonly InlineNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text' || node.type === 'code') {
        return node.text
      }
      return node.type === 'break' ? ' ' : shownText(node.children)
    })
    .join('')
}

/**
 * Where each word sits in the shown text, looked for in order after the one before: exactly as
 * written first, else ignoring case. A word not found is skipped.
 */
export function wordRanges(shown: string, words: readonly string[]): Range[] {
  const lower = shown.toLowerCase()
  const ranges: Range[] = []
  let from = 0
  for (const word of words) {
    const exact = shown.indexOf(word, from)
    const at = exact === -1 ? lower.indexOf(word.toLowerCase(), from) : exact
    if (word !== '' && at !== -1) {
      ranges.push([at, at + word.length])
      from = at + word.length
    }
  }
  return ranges
}

/** The text cut into pieces where ranges start and end, `start` being its offset in the whole. */
function pieces(text: string, start: number, ranges: readonly Range[]): Piece[] {
  const cuts = new Set([0, text.length])
  for (const [from, to] of ranges) {
    for (const at of [from - start, to - start]) {
      if (at > 0 && at < text.length) {
        cuts.add(at)
      }
    }
  }
  const sorted = [...cuts].toSorted((a, b) => a - b)
  return sorted.slice(0, -1).map((at, index) => {
    const end = sorted[index + 1] ?? text.length
    const hit = ranges.some(([from, to]) => from <= start + at && start + end <= to)
    return { text: text.slice(at, end), hit }
  })
}

/** Walks the nodes in shown order, keeping the offset of the next shown character. */
class Marker {
  private at = 0
  private readonly ranges: readonly Range[]

  constructor(ranges: readonly Range[]) {
    this.ranges = ranges
  }

  mark(nodes: readonly InlineNode[]): ShownNode[] {
    return nodes.map((node) => this.markOne(node))
  }

  private markOne(node: InlineNode): ShownNode {
    switch (node.type) {
      case 'text':
      case 'code': {
        const start = this.at
        this.at += node.text.length
        return { type: node.type, pieces: pieces(node.text, start, this.ranges) }
      }
      case 'break':
        this.at += 1
        return node
      case 'link':
        return { type: 'link', href: node.href, children: this.mark(node.children) }
      case 'strong':
      case 'em':
      case 'del':
        return { type: node.type, children: this.mark(node.children) }
    }
  }
}

/**
 * The nodes with the shown text inside `ranges` marked as a match. A match that crosses a mark,
 * such as bold, is marked on each side of it, and one inside code stays code.
 */
export const shownNodes = (nodes: readonly InlineNode[], ranges: readonly Range[] = []): ShownNode[] =>
  new Marker(ranges).mark(nodes)

import { cutBefore } from './clip.js'
import { parseInline, type InlineNode } from './notice-inline.js'

export { parseInline, type InlineNode } from './notice-inline.js'

/**
 * A notice's text as blocks: headings read as bold lines, lists stay lists, a fenced block is
 * code, and tables and block quotes collapse to a paragraph of one line.
 */
export type NoticeBlock =
  | { type: 'paragraph' | 'heading'; children: InlineNode[] }
  | { type: 'list'; start: number | null; items: InlineNode[][] }
  | { type: 'code'; text: string }

/** The most of a notice's source read; a notice never shows this much. */
const SOURCE_MAX = 10_000

const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/
const QUOTE = /^ {0,3}>/
const TABLE_RULE = /^[|:\- \t]+$/
const BLANK = /^[ \t]*$/

/** The line without up to three spaces of indent, or null when it is indented further. */
function unindented(line: string): string | null {
  const indent = line.length - line.trimStart().length
  return indent <= 3 && !line.startsWith('\t') ? line.trimStart() : null
}

const runOf = (text: string, char: string) => text.length - text.replace(new RegExp(`^\\${char}+`), '').length

/** A fence's marks, such as ``` or ~~~, when the line opens or closes one. */
function fenceMarks(line: string): string | null {
  const text = unindented(line) ?? ''
  const char = text.charAt(0)
  const count = char === '`' || char === '~' ? runOf(text, char) : 0
  if (count < 3 || (char === '`' && text.slice(count).includes('`'))) {
    return null
  }
  return char.repeat(count)
}

/** A heading's text, without its marks; null when the line is no heading. */
function headingText(line: string): string | null {
  const text = unindented(line) ?? ''
  const level = text.startsWith('#') ? runOf(text, '#') : 0
  const rest = text.slice(level)
  if (level === 0 || level > 6 || (rest !== '' && !rest.startsWith(' ') && !rest.startsWith('\t'))) {
    return null
  }
  const words = rest.trim()
  let cut = words.length
  while (cut > 0 && words.charAt(cut - 1) === '#') {
    cut--
  }
  const closing = words.length - cut
  const bare = words.slice(0, cut)
  return closing > 0 && (bare === '' || bare.endsWith(' ')) ? bare.trim() : words
}

/** A list item's number (null for a bullet) and text; null when the line is no item. */
function listItem(line: string): { number: number | null; text: string } | null {
  const text = line.trimStart()
  const digits = text.length - text.replace(/^\d{1,9}/, '').length
  const marker = digits > 0 ? text.charAt(digits) : text.charAt(0)
  const after = text.charAt(digits + 1)
  const bullet = digits === 0 && (marker === '-' || marker === '+' || marker === '*')
  const ordered = digits > 0 && (marker === '.' || marker === ')')
  if (!(bullet || ordered) || (after !== ' ' && after !== '\t') || RULE.test(line)) {
    return null
  }
  return { number: ordered ? Number(text.slice(0, digits)) : null, text: text.slice(digits + 2).trim() }
}

/** A table's cells split on unescaped pipes, the outer pipes dropped. */
function cells(row: string): string[] {
  const parts = row.trim().split(/(?<!\\)\|/)
  const first = parts[0]?.trim() === '' ? 1 : 0
  const last = parts.at(-1)?.trim() === '' ? parts.length - 1 : parts.length
  return parts
    .slice(first, last)
    .map((cell) => cell.trim())
    .filter((cell) => cell !== '')
}

/** Reads lines into blocks, each method taking the lines of one block. */
class BlockReader {
  private at = 0
  private readonly lines: readonly string[]

  constructor(lines: readonly string[]) {
    this.lines = lines
  }

  read(): NoticeBlock[] {
    const blocks: NoticeBlock[] = []
    while (this.at < this.lines.length) {
      const next = this.block()
      if (next !== null && !(next.type === 'paragraph' && next.children.length === 0)) {
        blocks.push(next)
      }
    }
    return blocks
  }

  private line(offset = 0): string | undefined {
    return this.lines[this.at + offset]
  }

  private isTable(): boolean {
    const rule = this.line(1) ?? ''
    return this.line()?.includes('|') === true && rule.includes('-') && TABLE_RULE.test(rule)
  }

  /** Whether the line starts a block other than a paragraph, which then ends. */
  private startsBlock(): boolean {
    const text = this.line() ?? ''
    const opens = fenceMarks(text) !== null || headingText(text) !== null || listItem(text) !== null
    return opens || RULE.test(text) || QUOTE.test(text) || this.isTable()
  }

  /** The block at the current line, or null for a line that shows nothing, such as a rule. */
  private block(): NoticeBlock | null {
    const text = this.line() ?? ''
    const marks = fenceMarks(text)
    if (marks !== null) {
      return this.fence(marks)
    }
    const heading = headingText(text)
    if (heading !== null || RULE.test(text) || BLANK.test(text)) {
      this.at++
      const children = parseInline(heading ?? '')
      return children.length === 0 ? null : { type: 'heading', children }
    }
    if (QUOTE.test(text)) {
      return this.quote()
    }
    if (listItem(text) !== null) {
      return this.list()
    }
    return this.isTable() ? this.table() : this.paragraph()
  }

  private fence(marks: string): NoticeBlock {
    const body: string[] = []
    this.at++
    for (let text = this.line(); text !== undefined; text = this.line()) {
      this.at++
      const closing = fenceMarks(text)
      if (
        closing !== null &&
        closing.startsWith(marks.charAt(0)) &&
        closing.length >= marks.length &&
        closing === text.trim()
      ) {
        break
      }
      body.push(text)
    }
    return { type: 'code', text: body.join('\n') }
  }

  private table(): NoticeBlock {
    const rows = [cells(this.line() ?? '')]
    this.at += 2
    for (let text = this.line(); text?.includes('|') === true && !BLANK.test(text); text = this.line()) {
      rows.push(cells(text))
      this.at++
    }
    return { type: 'paragraph', children: parseInline(rows.map((row) => row.join(', ')).join('; ')) }
  }

  private quote(): NoticeBlock {
    const said: string[] = []
    for (let text = this.line(); text !== undefined && QUOTE.test(text); text = this.line()) {
      said.push(text.replace(/^(?:[ \t]*>)+/, '').trim())
      this.at++
    }
    return { type: 'paragraph', children: parseInline(said.filter((part) => part !== '').join(' ')) }
  }

  /** Whether a list goes on past a blank line: the next line that holds text is another item. */
  private listGoesOn(): boolean {
    let offset = 0
    while (BLANK.test(this.line(offset) ?? 'end')) {
      offset++
    }
    return listItem(this.line(offset) ?? '') !== null
  }

  /** A list, nested items flattened into it; an indented line carries on the item above it. */
  private list(): NoticeBlock {
    const start = listItem(this.line() ?? '')?.number ?? null
    const items: string[][] = []
    for (let text = this.line(); text !== undefined; text = this.line()) {
      const item = listItem(text)
      if (item !== null) {
        items.push([item.text])
      } else if (/^[ \t]/.test(text) && !BLANK.test(text)) {
        items.at(-1)?.push(text.trim())
      } else if (!BLANK.test(text) || !this.listGoesOn()) {
        break
      }
      this.at++
    }
    return { type: 'list', start, items: items.map((parts) => parseInline(parts.join('\n'))) }
  }

  private paragraph(): NoticeBlock {
    const parts: string[] = []
    for (let text = this.line(); text !== undefined && !BLANK.test(text); text = this.line()) {
      if (parts.length > 0 && SETEXT.test(text)) {
        this.at++
        return { type: 'heading', children: parseInline(parts.join('\n')) }
      }
      if (parts.length > 0 && this.startsBlock()) {
        break
      }
      parts.push(text.trim())
      this.at++
    }
    return { type: 'paragraph', children: parseInline(parts.join('\n')) }
  }
}

/** Reads a notice's Markdown into blocks; raw HTML stays text, and nothing it holds is markup. */
export function noticeBlocks(text: string): NoticeBlock[] {
  const capped = text.length > SOURCE_MAX ? text.slice(0, cutBefore(text, SOURCE_MAX)) : text
  return new BlockReader(capped.replace(/\r\n?/g, '\n').split('\n')).read()
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)/
const QUOTE = /^ {0,3}>/
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/
const RULE = /^(?:-{3,}|\*{3,}|_{3,})$/

/** A Markdown message as Slack shows it, and how many of its line breaks Slack joins away. */
export interface SlackMarkdown {
  text: string
  joined: number
}

/**
 * What a line is to the paragraph above it: a fence, a blank, a block whose next line keeps its
 * break (a heading, a rule, a quote), a list item, or text a soft break joins.
 */
type LineKind = 'fence' | 'blank' | 'closed' | 'item' | 'text'

const isRule = (line: string) => line.search(/\S/) <= 3 && RULE.test(line.replace(/\s/g, ''))

function lineKind(line: string): LineKind {
  if (FENCE.test(line)) {
    return 'fence'
  }
  if (line.trim() === '') {
    return 'blank'
  }
  if (HEADING.test(line) || QUOTE.test(line) || isRule(line)) {
    return 'closed'
  }
  return LIST_ITEM.test(line) ? 'item' : 'text'
}

/** The two lines as the server joins them: nothing between, a hard break's mark dropped too. */
function joinLines(last: string, line: string): string {
  const before = last.trimEnd()
  return `${before.endsWith('\\') ? before.slice(0, -1) : before}${line.trimStart()}`
}

/**
 * The text as the Slack client posts `text/markdown`: it turns each paragraph into one section
 * and drops the line breaks inside it, hard breaks included, so lines that a single break
 * separates run together. Blank lines, list items, quotes, headings and code keep their lines.
 */
export function slackMarkdown(text: string): SlackMarkdown {
  const out: string[] = []
  let joined = 0
  let fence: string | null = null
  let open = false
  for (const line of text.split(/\r?\n/)) {
    if (fence !== null) {
      out.push(line)
      fence = FENCE.exec(line)?.[1]?.startsWith(fence) === true ? null : fence
      continue
    }
    const kind = lineKind(line)
    if (kind === 'text' && open) {
      out.push(joinLines(out.pop() ?? '', line))
      joined += 1
      continue
    }
    out.push(line)
    fence = kind === 'fence' ? (FENCE.exec(line)?.[1] ?? null) : null
    open = kind === 'text' || kind === 'item'
  }
  return { text: out.join('\n'), joined }
}

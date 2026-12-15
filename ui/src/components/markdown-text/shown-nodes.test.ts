import { describe, expect, it } from 'vitest'
import { lineNodes } from './parsed'
import { shownNodes, shownText, wordRanges, type ShownNode } from './shown-nodes'

/** The shown text with each match in brackets and each mark named, to compare in one string. */
function drawn(nodes: readonly ShownNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return node.pieces.map((piece) => (piece.hit ? `[${piece.text}]` : piece.text)).join('')
        case 'code': {
          const inside = node.pieces.map((piece) => (piece.hit ? `[${piece.text}]` : piece.text)).join('')
          return `<code>${inside}</code>`
        }
        case 'break':
          return ' '
        case 'link':
          return `<a>${drawn(node.children)}</a>`
        case 'strong':
        case 'em':
        case 'del':
          return `<${node.type}>${drawn(node.children)}</${node.type}>`
      }
    })
    .join('')
}

const marked = (text: string, words: readonly string[]) => {
  const nodes = lineNodes(text)
  return drawn(shownNodes(nodes, wordRanges(shownText(nodes), words)))
}

describe('matches marked inside rendered text', () => {
  it('marks a match in plain text, in bold and in code, keeping each style', () => {
    expect(marked('the **fix** is in `deploy fix` now', ['fix', 'fix'])).toBe(
      'the <strong>[fix]</strong> is in <code>deploy [fix]</code> now',
    )
  })

  it('marks a match that crosses a mark on each side of it', () => {
    expect(marked('in **src/app**.ts here', ['app.ts'])).toBe('in <strong>src/[app]</strong>[.ts] here')
  })

  it('finds words in order, ignoring case when the exact spelling is not there', () => {
    expect(marked('Deploy then deploy', ['deploy'])).toBe('Deploy then [deploy]')
    expect(marked('DEPLOY it', ['deploy'])).toBe('[DEPLOY] it')
    expect(marked('nothing here', ['absent'])).toBe('nothing here')
  })

  it('marks a link text and drops the marks of the source', () => {
    expect(marked('see [the PR](https://example.com/pull/1) soon', ['PR'])).toBe('see <a>the [PR]</a> soon')
  })

  it('drops block marks and keeps code-like text literal', () => {
    expect(marked('## Done\n- ran `rm *.log`\n- kept __init__.py', ['init'])).toBe(
      'Done ran <code>rm *.log</code>; kept __[init]__.py',
    )
  })

  it('cuts by shown characters, never inside a mark', () => {
    const nodes = lineNodes(`**${'word '.repeat(30).trim()}** tail`, 20)
    expect(drawn(shownNodes(nodes))).toBe('<strong>word word word word</strong>\u2026')
  })
})

import { clipBlocks, clipMarkdownLine, noticeBlocks, oneLineNodes, parseInline, stripMarkdown } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { firstLine } from './closing-line.js'

const text = (value: string) => ({ type: 'text', text: value, raw: value })

describe('notice Markdown', () => {
  it('reads bold, italics, code, links and line breaks', () => {
    expect(parseInline('**done** and *also* `pnpm check`')).toEqual([
      { type: 'strong', mark: '**', children: [text('done')] },
      text(' and '),
      { type: 'em', mark: '*', children: [text('also')] },
      text(' '),
      { type: 'code', text: 'pnpm check' },
    ])
    expect(parseInline('see [the PR](https://example.com/pr/1)\nnext')).toEqual([
      text('see '),
      { type: 'link', href: 'https://example.com/pr/1', dest: 'https://example.com/pr/1', children: [text('the PR')] },
      { type: 'break' },
      text('next'),
    ])
  })

  it('keeps code-like text literal', () => {
    for (const plain of [
      '__init__.py',
      'the __init__ method',
      'snake_case_names_here',
      'rm -rf *.log *.tmp',
      'src/**/*.ts and lib/**/*.js',
      'x**2 + y**2',
      '/usr/lib/__pycache__/mod.pyc',
      'a * b * c',
      'f(*args, **kwargs)',
      '~/notes and ~/work',
      'my_var_ = other_var_',
    ]) {
      expect(stripMarkdown(plain), plain).toBe(plain)
      expect(
        parseInline(plain).every((node) => node.type === 'text'),
        plain,
      ).toBe(true)
    }
  })

  it('leaves unbalanced marks as they are and pairs nested ones', () => {
    expect(stripMarkdown('**not closed')).toBe('**not closed')
    expect(stripMarkdown('`not closed')).toBe('`not closed')
    expect(stripMarkdown('[no link](')).toBe('[no link](')
    expect(parseInline('***both***')).toEqual([
      { type: 'em', mark: '*', children: [{ type: 'strong', mark: '**', children: [text('both')] }] },
    ])
    expect(parseInline('**bold *and em***')).toEqual([
      {
        type: 'strong',
        mark: '**',
        children: [text('bold '), { type: 'em', mark: '*', children: [text('and em')] }],
      },
    ])
    expect(stripMarkdown('**a `**` b**')).toBe('a ** b')
    expect(stripMarkdown('\\*not em\\*')).toBe('*not em*')
  })

  it('opens only http and https links', () => {
    const [link] = parseInline('[run](javascript:alert(1))')
    expect(link).toMatchObject({ type: 'link', href: null })
    expect(parseInline('<https://example.com/a>')).toMatchObject([{ type: 'link', href: 'https://example.com/a' }])
    expect(parseInline('at https://example.com/a_b_c.')).toMatchObject([
      text('at '),
      { type: 'link', href: 'https://example.com/a_b_c' },
      text('.'),
    ])
  })

  it('never turns the text into markup', () => {
    const attack = '<img src=x onerror=alert(1)> <script>alert(1)</script> [x](data:text/html,<b>)'
    const nodes = parseInline(attack)
    expect(nodes.every((node) => node.type === 'text' || (node.type === 'link' && node.href === null))).toBe(true)
    expect(stripMarkdown(attack)).toContain('<script>alert(1)</script>')
  })

  it('reads headings, lists and code blocks, and collapses tables, images and quotes', () => {
    const source = [
      '# Done',
      '',
      '- one',
      '  - nested',
      '2. two',
      '',
      '```ts',
      'const a = 1',
      '```',
      '',
      '| Name | State |',
      '| --- | --- |',
      '| api | green |',
      '',
      '> quoted',
      '> on two lines',
      '',
      'An ![diagram](https://example.com/a.png) here',
    ].join('\n')
    expect(noticeBlocks(source).map((block) => block.type)).toEqual([
      'heading',
      'list',
      'code',
      'paragraph',
      'paragraph',
      'paragraph',
    ])
    expect(stripMarkdown(source).split('\n')).toEqual([
      'Done',
      '\u2022 one',
      '\u2022 nested',
      '\u2022 two',
      'const a = 1',
      'Name, State; api, green',
      'quoted on two lines',
      'An diagram here',
    ])
  })

  it('puts every block on one line for a one-line surface', () => {
    const nodes = oneLineNodes(noticeBlocks('**Done**\nnext\n\n- a\n- b'))
    expect(nodes.some((node) => node.type === 'break')).toBe(false)
    const shown = nodes.map((node) => {
      if (node.type === 'strong') {
        return '[b]'
      }
      return node.type === 'text' ? node.text : ''
    })
    expect(shown.join('')).toBe('[b] next a; b')
  })

  it('cuts the rendered text, never the source, and leaves no mark open', () => {
    const long = `**${'word '.repeat(40).trim()}** and \`code\``
    const line = clipMarkdownLine(parseInline(long), 33)
    expect(line).toBe(`**${'word '.repeat(6).trim()} wo**\u2026`)
    expect(stripMarkdown(line)).toBe(`${'word '.repeat(6).trim()} wo\u2026`)
    const linked = clipMarkdownLine(parseInline(`[${'label '.repeat(10)}](https://example.com) after`), 12)
    expect(stripMarkdown(linked)).toBe('label label\u2026')
    const blocks = clipBlocks(noticeBlocks(`${'a'.repeat(500)}\n\nsecond`), 100)
    expect(blocks).toHaveLength(1)
    expect(stripMarkdown(clipMarkdownLine(parseInline(long), 1000))).not.toContain('*')
  })

  it('reads very long text quickly', () => {
    const hostile = '*a _b [c `d **e '.repeat(4000)
    const started = performance.now()
    noticeBlocks(hostile)
    stripMarkdown('['.repeat(20_000))
    stripMarkdown('`'.repeat(20_000))
    expect(performance.now() - started).toBeLessThan(2000)
    expect(stripMarkdown(`**${'x'.repeat(50_000)}**`).length).toBeLessThan(10_001)
  })

  it("keeps a closing line's Markdown, cut by what it shows", () => {
    expect(firstLine('## **Shipped** the `fix`\n\nmore')).toBe('**Shipped** the `fix`')
    expect(firstLine('- [PR 12](https://example.com/pr/12) opened\n- next')).toBe(
      '[PR 12](https://example.com/pr/12) opened',
    )
    expect(firstLine('```\n\n```\n\nDone')).toBe('Done')
    const cut = firstLine(`Opened **${'a long bold phrase '.repeat(10).trim()}** today`)
    expect(cut.endsWith('**\u2026')).toBe(true)
    expect(stripMarkdown(cut)).not.toContain('*')
  })
})

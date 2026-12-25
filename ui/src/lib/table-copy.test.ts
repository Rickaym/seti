import type { ExtraProps } from 'react-markdown'
import { describe, expect, it } from 'vitest'
import { tableHtml, tableText, tableTsv, type TableText } from './table-copy'

type Element = NonNullable<ExtraProps['node']>
type Child = Element['children'][number]

const text = (value: string): Child => ({ type: 'text', value })

const el = (tagName: string, children: (Child | string)[] = [], properties: Element['properties'] = {}): Element => ({
  type: 'element',
  tagName,
  properties,
  children: children.map((child) => (typeof child === 'string' ? text(child) : child)),
})

const row = (cell: 'th' | 'td', ...cells: (Child | string)[][]) =>
  el(
    'tr',
    cells.map((children) => el(cell, children)),
  )

/** A table as remark-gfm builds it, with the newlines it leaves between elements. */
const table = el('table', [
  text('\n'),
  el('thead', [row('th', ['Name'], ['Link'], ['Count'])]),
  text('\n'),
  el('tbody', [
    row('td', ['build'], [el('a', ['the docs'], { href: 'https://example.com' })], ['1,200']),
    text('\n'),
    row('td', [el('code', ['pnpm\ttest'])], ['line one', el('br'), 'line two'], [el('img', [], { alt: 'chart' })]),
  ]),
])

describe('tableText', () => {
  it('reads header and body cells as the page shows them', () => {
    expect(tableText(table)).toEqual({
      head: [['Name', 'Link', 'Count']],
      body: [
        ['build', 'the docs', '1,200'],
        ['pnpm test', 'line one line two', 'chart'],
      ],
    })
  })

  it('collapses runs of white space and trims each cell', () => {
    const spaced = el('table', [el('tbody', [row('td', ['  a \n\n b  '], ['\tc\t'])])])
    expect(tableText(spaced).body).toEqual([['a b', 'c']])
  })

  it('reads nothing from a missing tree', () => {
    expect(tableText(undefined)).toEqual({ head: [], body: [] })
  })
})

const sample: TableText = {
  head: [['Name', 'Count']],
  body: [
    ['a & b', '<1>'],
    ['"q"', '2'],
  ],
}

describe('tableTsv', () => {
  it('separates cells with tabs and rows with newlines, header first', () => {
    expect(tableTsv(sample)).toBe('Name\tCount\na & b\t<1>\n"q"\t2')
  })
})

describe('tableHtml', () => {
  it('writes a plain table with the header in thead and escaped text', () => {
    expect(tableHtml(sample)).toBe(
      '<table><thead><tr><th>Name</th><th>Count</th></tr></thead>' +
        '<tbody><tr><td>a &amp; b</td><td>&lt;1&gt;</td></tr><tr><td>&quot;q&quot;</td><td>2</td></tr></tbody></table>',
    )
  })

  it('leaves out an empty section', () => {
    expect(tableHtml({ head: [['A']], body: [] })).toBe('<table><thead><tr><th>A</th></tr></thead></table>')
  })
})

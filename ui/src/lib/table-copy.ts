import type { ExtraProps } from 'react-markdown'

type TableNode = NonNullable<ExtraProps['node']>
type ChildNode = TableNode['children'][number]

/** A rendered table's cells as text: its header rows, then its body rows. */
export interface TableText {
  head: string[][]
  body: string[][]
}

const isElement = (node: ChildNode): node is TableNode => node.type === 'element'

/** What a node reads as: a link or inline code as its text, a line break as a space. */
function textOf(node: ChildNode): string {
  if (node.type === 'text') {
    return node.value
  }
  if (!isElement(node)) {
    return ''
  }
  if (node.tagName === 'br') {
    return ' '
  }
  if (node.tagName === 'img') {
    return typeof node.properties.alt === 'string' ? node.properties.alt : ''
  }
  return node.children.map(textOf).join('')
}

/** A cell's text on one line, so tabs and newlines never split a pasted cell. */
const cellText = (cell: TableNode): string => textOf(cell).replace(/\s+/g, ' ').trim()

const rowCells = (row: TableNode): string[] =>
  row.children
    .filter(isElement)
    .flatMap((cell) => (cell.tagName === 'th' || cell.tagName === 'td' ? [cellText(cell)] : []))

/** The rows of a table section, or of the table itself when its rows sit directly in it. */
const sectionRows = (section: TableNode): string[][] =>
  section.children.filter(isElement).flatMap((row) => (row.tagName === 'tr' ? [rowCells(row)] : []))

/** The text of each cell of a Markdown table's tree, header rows apart from body rows. */
export function tableText(table: TableNode | undefined): TableText {
  const text: TableText = { head: [], body: [] }
  if (table === undefined) {
    return text
  }
  text.body.push(...sectionRows(table))
  for (const section of table.children.filter(isElement)) {
    if (section.tagName === 'thead') {
      text.head.push(...sectionRows(section))
    } else if (section.tagName === 'tbody' || section.tagName === 'tfoot') {
      text.body.push(...sectionRows(section))
    }
  }
  return text
}

/** Tab-separated cells, one line per row, as spreadsheets and plain editors paste them. */
export function tableTsv({ head, body }: TableText): string {
  return [...head, ...body].map((row) => row.join('\t')).join('\n')
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const htmlRow = (row: string[], cell: 'th' | 'td'): string =>
  row.map((text) => `<${cell}>${escapeHtml(text)}</${cell}>`).join('')

const htmlRows = (rows: string[][], cell: 'th' | 'td'): string =>
  rows.map((row) => `<tr>${htmlRow(row, cell)}</tr>`).join('')

/** A plain HTML table of the cells, which documents, sheets and mail paste as a real table. */
export function tableHtml({ head, body }: TableText): string {
  const thead = head.length === 0 ? '' : `<thead>${htmlRows(head, 'th')}</thead>`
  const tbody = body.length === 0 ? '' : `<tbody>${htmlRows(body, 'td')}</tbody>`
  return `<table>${thead}${tbody}</table>`
}

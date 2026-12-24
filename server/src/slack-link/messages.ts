import { plainLine, withoutHidden } from '@seti/shared'
import { isSlackTs, slackTime } from '../sources/refs.js'

/** One Slack message as the agent gets it. */
export interface SlackMessage {
  ts: string
  author: string
  /** When it was posted, as an ISO time. */
  at: string
  text: string
}

/** The most of an answer Seti parses; a longer thread is cut to its first messages anyway. */
const ANSWER_CHARS = 256 * 1024

/** The most messages one read asks for and Seti parses, counted from the start of the thread. */
export const MESSAGE_LIMIT = 100

/** Reads CSV one character at a time, as RFC 4180 writes it. */
class CsvReader {
  readonly rows: string[][] = []
  private row: string[] = []
  private field = ''
  private quoted = false

  private readonly maxRows: number

  constructor(maxRows: number) {
    this.maxRows = maxRows
  }

  get full(): boolean {
    return this.rows.length >= this.maxRows
  }

  /** Takes the character at `at`; returns how many it took, two for a doubled quote. */
  take(text: string, at: number): number {
    const char = text.charAt(at)
    if (this.quoted) {
      return this.inQuotes(char, text.charAt(at + 1))
    }
    if (char === '"' && this.field === '') {
      this.quoted = true
    } else if (char === ',' || char === '\n') {
      this.endField(char === '\n')
    } else if (char !== '\r') {
      this.field += char
    }
    return 1
  }

  /** The rows, with a last one that had no line break after it. */
  end(): string[][] {
    if (this.field !== '' || this.row.length > 0) {
      this.endField(true)
    }
    return this.rows
  }

  private inQuotes(char: string, next: string): number {
    if (char !== '"') {
      this.field += char
      return 1
    }
    if (next === '"') {
      this.field += '"'
      return 2
    }
    this.quoted = false
    return 1
  }

  private endField(endsRow: boolean): void {
    this.row.push(this.field)
    this.field = ''
    if (endsRow) {
      this.rows.push(this.row)
      this.row = []
    }
  }
}

/** The first `maxRows` rows of a CSV text: quoted fields may hold commas, quotes and breaks. */
export function csvRows(text: string, maxRows = Infinity): string[][] {
  const reader = new CsvReader(maxRows)
  for (let at = 0; at < text.length && !reader.full;) {
    at += reader.take(text, at)
  }
  return reader.full ? reader.rows : reader.end()
}

type Columns = Readonly<Record<string, number>>

const rawCell = (row: readonly string[], columns: Columns, name: string): string => {
  const at = columns[name]
  return at === undefined ? '' : (row[at] ?? '')
}

const cell = (row: readonly string[], columns: Columns, name: string) => rawCell(row, columns, name).trim()

function authorOf(row: readonly string[], columns: Columns): string {
  const names = ['realname', 'username', 'botname', 'userid'].map((name) => cell(row, columns, name))
  return plainLine(names.find((name) => name !== '') ?? 'someone')
}

function timeOf(row: readonly string[], columns: Columns, ts: string): string {
  const given = Date.parse(cell(row, columns, 'time'))
  return Number.isNaN(given) ? slackTime(ts) : new Date(given).toISOString()
}

/**
 * The messages of a thread read with the Slack client's `conversations_replies`: CSV with a
 * header row naming MsgID, the author's names, Text and Time. Rows without a message id are left
 * out; an answer in any other shape gives none.
 */
export function threadMessages(answer: string): SlackMessage[] {
  const [header, ...rows] = csvRows(answer.slice(0, ANSWER_CHARS), MESSAGE_LIMIT + 1)
  const columns: Columns = Object.fromEntries((header ?? []).map((name, at) => [name.trim().toLowerCase(), at]))
  if (columns.msgid === undefined || columns.text === undefined) {
    return []
  }
  return rows.flatMap((row) => {
    const ts = cell(row, columns, 'msgid')
    if (!isSlackTs(ts)) {
      return []
    }
    return [
      {
        ts,
        author: authorOf(row, columns),
        at: timeOf(row, columns, ts),
        text: withoutHidden(rawCell(row, columns, 'text')).text,
      },
    ]
  })
}

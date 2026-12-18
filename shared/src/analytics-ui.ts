import { z } from 'zod'
import type { FileKind } from './files.js'

/** How long a query was, by band; never the query. */
const QUERY_BANDS = ['empty', '1-2', '3-5', '6-15', '16+'] as const
/** How many results a search showed, by band. */
const RESULT_BANDS = ['0', '1-5', '6-50', '51+'] as const
/** How long a message was, by band; never its text. */
const TEXT_BANDS = ['empty', 'short', 'medium', 'long', 'very_long'] as const

type QueryBand = (typeof QUERY_BANDS)[number]
type ResultBand = (typeof RESULT_BANDS)[number]
type TextBand = (typeof TEXT_BANDS)[number]

export function queryBand(length: number): QueryBand {
  if (length <= 0) {
    return 'empty'
  }
  if (length <= 2) {
    return '1-2'
  }
  if (length <= 5) {
    return '3-5'
  }
  return length <= 15 ? '6-15' : '16+'
}

export function resultBand(count: number): ResultBand {
  if (count <= 0) {
    return '0'
  }
  if (count <= 5) {
    return '1-5'
  }
  return count <= 50 ? '6-50' : '51+'
}

export function textBand(length: number): TextBand {
  if (length <= 0) {
    return 'empty'
  }
  if (length <= 80) {
    return 'short'
  }
  if (length <= 400) {
    return 'medium'
  }
  return length <= 2000 ? 'long' : 'very_long'
}

/** The most attachments a send reports; a send with more still counts, at this number. */
const ATTACHMENTS_MAX = 50

/** The attachment count a send reports, held to the catalogue's range so the event is kept. */
export const attachmentCount = (count: number) => Math.min(ATTACHMENTS_MAX, Math.max(0, Math.round(count)))

/** Every file kind, as a record so a kind added to `FileKind` fails to compile until named here. */
const FILE_KIND_NAMES: Record<FileKind, true> = {
  markdown: true,
  mermaid: true,
  csv: true,
  text: true,
  spreadsheet: true,
  pdf: true,
  image: true,
  audio: true,
  video: true,
  binary: true,
}
const FILE_KINDS = Object.keys(FILE_KIND_NAMES) as [FileKind, ...FileKind[]]

/** Where a palette pick went: a kind of place, a group of commands, or a conversation hit. */
const PALETTE_TARGETS = [
  'section',
  'settings',
  'agent',
  'archived',
  'pr',
  'context',
  'current_agent',
  'general',
  'view',
  'settings_command',
  'conversation',
  'search_setup',
] as const

const MESSAGE_KINDS = ['message', 'runtime_command', 'shell', 'seti_command', 'mod_command'] as const

/** What the user's client reports of the palette, search, files and the reply box (ANL-14). */
export const UI_EVENTS = {
  palette_used: z.strictObject({
    mode: z.enum(['places', 'commands', 'conversations']),
    target: z.enum(PALETTE_TARGETS),
    query: z.enum(QUERY_BANDS),
    results: z.enum(RESULT_BANDS),
  }),
  search_used: z.strictObject({
    scope: z.enum(['files']),
    mode: z.enum(['name', 'text']),
    query: z.enum(QUERY_BANDS),
    results: z.enum(RESULT_BANDS),
  }),
  file_opened: z.strictObject({ kind: z.enum(FILE_KINDS), editable: z.boolean() }),
  composer_sent: z.strictObject({
    kind: z.enum(MESSAGE_KINDS),
    length: z.enum(TEXT_BANDS),
    attachments: z.number().int().min(0).max(ATTACHMENTS_MAX),
    interrupt: z.boolean(),
    while_running: z.boolean(),
  }),
}

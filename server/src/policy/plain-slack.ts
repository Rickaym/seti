import {
  notifiesEveryone,
  readableSlack,
  slackPlace,
  type MessageEdit,
  type MessagingTools,
  type RequestPlain,
} from '@seti/shared'
import { oneLineName, shownMessage } from './plain-message.js'

/** What Seti knows when it words a Slack call: names by id, and file names from earlier calls. */
export interface SlackLookup {
  names: ReadonlyMap<string, string>
  /** The day Seti last saw the destination's name, when that is long ago; null otherwise. */
  staleSince: string | null
  /** The name the agent gave a file it uploaded earlier in the turn; null when none. */
  fileName: (fileId: string) => string | null
}

type Verb = 'send' | 'draft' | 'schedule' | 'upload'

type Field = 'id' | 'file' | 'ts' | 'text' | 'flag' | 'time' | 'files'

/** Each Slack tool Seti words, with every argument it accounts for; any other argument shows raw. */
const TOOLS: Readonly<Record<string, { verb: Verb; fields: Readonly<Record<string, Field>> }>> = {
  slack_send_message: {
    verb: 'send',
    fields: {
      channel_id: 'id',
      message: 'text',
      thread_ts: 'ts',
      reply_broadcast: 'flag',
      unfurl_app_links: 'flag',
      draft_id: 'text',
    },
  },
  slack_send_message_draft: {
    verb: 'draft',
    fields: { channel_id: 'id', message: 'text', thread_ts: 'ts', file_ids: 'files' },
  },
  slack_schedule_message: {
    verb: 'schedule',
    fields: {
      channel_id: 'id',
      message: 'text',
      post_at: 'time',
      thread_ts: 'ts',
      reply_broadcast: 'flag',
      file_ids: 'files',
    },
  },
  slack_complete_file_upload: {
    verb: 'upload',
    fields: { channel_id: 'id', file_id: 'file', initial_comment: 'text', thread_ts: 'ts', title: 'text' },
  },
}

export const SLACK_ID = /^[CGDUW][A-Z0-9]{8,11}$/
const FILE_ID = /^F[A-Z0-9]{8,11}$/
export const TS = /^\d{6,12}\.\d{1,8}$/
const VALID: Readonly<Record<Field, (value: unknown) => boolean>> = {
  id: (value) => typeof value === 'string' && SLACK_ID.test(value),
  file: (value) => typeof value === 'string' && FILE_ID.test(value),
  ts: (value) => typeof value === 'string' && TS.test(value),
  text: (value) => typeof value === 'string',
  flag: (value) => typeof value === 'boolean',
  time: (value) => typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 1e11,
  files: (value) => Array.isArray(value) && value.every((id) => typeof id === 'string' && FILE_ID.test(id)),
}

/** The Slack tool a call names; undefined for any other. Its server's identity is checked apart. */
export function slackTool(tool: string): string | undefined {
  const [prefix, server, ...rest] = tool.split('__')
  const name = rest.join('__')
  return prefix === 'mcp' && server !== undefined && name in TOOLS ? name : undefined
}

const named = (draft: boolean) =>
  Object.entries(TOOLS).flatMap(([name, spec]) => ((spec.verb === 'draft') === draft ? [name] : []))

/** The Slack server's tools by what they do; every entry but a draft puts something before people. */
export const SLACK_PATTERNS: MessagingTools = {
  send: named(false),
  read: ['slack_read_*', 'slack_search_*', 'slack_list_*', 'slack_get_reactions'],
  thread: ['slack_read_thread'],
  manage: named(true),
}

/** A channel or person by the name Seti learned, else its id, saying the name is not known. */
export const slackDisplay = (id: string, name: string | null): string =>
  oneLineName(slackPlace(id, new Map(name === null ? [] : [[id, name]])))

/** Every argument is one the tool's entry accounts for, of the type it expects. */
function accounted(fields: Readonly<Record<string, Field>>, input: Record<string, unknown>): boolean {
  return Object.entries(input).every(([key, value]) => {
    const field = fields[key]
    return field !== undefined && (value === undefined || VALID[field](value))
  })
}

const text = (input: Record<string, unknown>, key: string) => {
  const value = input[key]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** Where a call goes as people read it, and whether it is a person and a name Seti knows. */
function placeOf(target: string, names: ReadonlyMap<string, string>) {
  const person = /^[UW]/.test(target) || (target.startsWith('D') && names.has(target))
  return { place: slackDisplay(target, names.get(target) ?? null), person, known: names.has(target) }
}

function headline(verb: Verb, where: ReturnType<typeof placeOf>, thread: boolean, file: string): string {
  const { place, person } = where
  const inThread = `a thread ${person ? 'with' : 'in'} ${place}`
  const what = thread ? `a reply in ${inThread}` : `a message to ${place}`
  switch (verb) {
    case 'send':
      if (thread) {
        return `Reply in ${inThread}`
      }
      return person ? `Message ${place}` : `Send to ${place}`
    case 'draft':
      return `Draft ${what}`
    case 'schedule':
      return `Schedule ${what}`
    case 'upload':
      return `Upload ${file} to ${thread ? 'a thread in ' : ''}${place}`
  }
}

const when = (seconds: number) => `For ${new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`

const plural = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`

interface Facts {
  notes: string[]
  warn: boolean
  careful: boolean
}

/** The facts a send states under its headline, and whether any of them asks for a careful read. */
function factsOf(verb: Verb, input: Record<string, unknown>, place: string, raw: string): Facts {
  const files = Array.isArray(input.file_ids) ? input.file_ids.length : 0
  const broadcast = notifiesEveryone(raw)
  const notes = [
    typeof input.post_at === 'number' ? when(input.post_at) : '',
    broadcast ? `Notifies everyone in ${place}` : '',
    input.reply_broadcast === true ? `Also posts to ${place}` : '',
    files > 0 ? `With ${plural(files, 'attached file')}` : '',
    text(input, 'draft_id') === null ? '' : 'Then deletes its draft',
  ].filter((note) => note !== '')
  const careful = broadcast || input.reply_broadcast === true || files > 0 || verb === 'upload'
  return { notes, warn: broadcast, careful }
}

/** The file an upload shares: the title it sets, else the name it was uploaded with this turn. */
function fileOf(input: Record<string, unknown>, look: SlackLookup): string {
  const id = text(input, 'file_id')
  const name = text(input, 'title') ?? (id === null ? null : look.fileName(id))
  return name === null || oneLineName(name) === '' ? 'a file' : `"${oneLineName(name, 60)}"`
}

/** Slack's broadcast markup as its readers see it: `<!here>` reads `@here`. */
export const readableBroadcasts = (body: string) =>
  body
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/gi, (_whole, word: string) => `@${word.toLowerCase()}`)
    .replace(/<!subteam\^[A-Z0-9]+(?:\|[^>]*)?>/g, '@user-group')

/** The most characters Slack keeps of one message's text. */
export const MESSAGE_MAX = 40_000

const bodyField = (verb: Verb) => (verb === 'upload' ? 'initial_comment' : 'message')

/** The send's parts Seti needs: its destination, and its message or an upload's comment. */
function partsOf(verb: Verb, input: Record<string, unknown>) {
  const target = text(input, 'channel_id')
  const body = text(input, bodyField(verb))
  const complete = verb === 'upload' || (target !== null && body !== null)
  return complete ? { target, body } : null
}

/** A send that names its place: the headline, the facts under it, and whether it is quick. */
function placed(verb: Verb, input: Record<string, unknown>, look: SlackLookup, shown: Shown & { target: string }) {
  const where = placeOf(shown.target, look.names)
  const facts = factsOf(verb, input, where.place, shown.raw)
  const hidden = shown.hid ? ['Hidden characters removed here'] : []
  const stale = look.staleSince === null ? [] : [`Name last seen ${look.staleSince}`]
  const notes = [...facts.notes, ...stale, ...hidden]
  const thread = text(input, 'thread_ts') !== null
  return {
    actions: [{ text: headline(verb, where, thread, shown.file), title: null, quoted: false }],
    note: notes.length === 0 ? null : notes.join('. '),
    warn: facts.warn || shown.hid,
    quick: where.known && !facts.careful && stale.length === 0 && !shown.hid,
  }
}

/** What a send carries as the request shows it. */
interface Shown {
  raw: string
  message: string | null
  hid: boolean
  file: string
}

/**
 * A Slack send, draft, schedule or upload in plain words, from the call's own arguments and the
 * names Seti learned from Slack; null for any other call, or one with an argument Seti does not
 * account for, so it shows as written.
 */
export function plainSlack(tool: string, input: Record<string, unknown>, look: SlackLookup): RequestPlain | null {
  const name = slackTool(tool)
  const spec = name === undefined ? undefined : TOOLS[name]
  const parts = spec === undefined || !accounted(spec.fields, input) ? null : partsOf(spec.verb, input)
  if (spec === undefined || parts === null) {
    return null
  }
  const message =
    parts.body === null ? null : shownMessage(readableBroadcasts(readableSlack(parts.body, look.names, false)))
  const file = spec.verb === 'upload' ? fileOf(input, look) : ''
  const shown = { raw: parts.body ?? '', message: message?.text ?? null, hid: message?.hid === true, file }
  const sends = spec.verb !== 'draft'
  const edit: MessageEdit | null =
    parts.body === null
      ? null
      : {
          field: bodyField(spec.verb),
          max: MESSAGE_MAX,
          broadcasts: true,
          subject: null,
          html: null,
          simplifies: false,
        }
  if (parts.target === null) {
    const action = { text: `Upload ${file} without sharing it`, title: null, quoted: false }
    const bare = { note: null, warn: false, email: null, others: 0, steps: null, accounted: true }
    return { ...bare, actions: [action], quick: !shown.hid, message: shown.message, sends: false, edit }
  }
  const where = placed(spec.verb, input, look, { ...shown, target: parts.target })
  return { ...where, message: shown.message, sends, edit, email: null, others: 0, steps: null, accounted: true }
}

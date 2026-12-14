import { inQuotes, isRecord, type RequestPlain } from '@seti/shared'
import { accountedGmail, GMAIL_TOOLS, gmailTool, type GmailVerb } from './plain-gmail-table.js'
import { senderOf, type GmailLookup } from './plain-gmail-thread.js'
import { plainEmail } from './plain-gmail.js'
import { oneLineName } from './plain-message.js'

const words = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((one): one is string => typeof one === 'string').map((one) => oneLineName(one, 60))
    : []

const quotedOf = (value: unknown, max = 80) => (typeof value === 'string' ? inQuotes(oneLineName(value, max)) : null)

/** The mail a filter matches, as one clause per criterion it sets. */
function criteriaOf(criteria: Record<string, unknown>): string[] {
  const size = typeof criteria.size === 'number' ? String(criteria.size) : null
  const than = criteria.sizeComparison === 'LARGER' ? 'larger' : 'smaller'
  const clauses = [
    typeof criteria.from === 'string' ? `from ${oneLineName(criteria.from)}` : null,
    typeof criteria.to === 'string' ? `to ${oneLineName(criteria.to)}` : null,
    criteria.subject === undefined ? null : `subject ${quotedOf(criteria.subject) ?? ''}`,
    words(criteria.containWords).length > 0 ? `with any of ${words(criteria.containWords).join(', ')}` : null,
    words(criteria.doesNotContainWords).length > 0 ? `without ${words(criteria.doesNotContainWords).join(', ')}` : null,
    criteria.query === undefined ? null : `matching ${quotedOf(criteria.query, 120) ?? ''}`,
    criteria.hasAttachment === true ? 'with an attachment' : null,
    size === null ? null : `${than} than ${size} bytes`,
  ]
  return clauses.filter((one): one is string => one !== null)
}

/** What a filter does to the mail it matches, and whether that hides mail from the inbox. */
function filterAction(action: Record<string, unknown>) {
  const adds = words(action.addLabelIds)
  const removes = words(action.removeLabelIds)
  const binned: string[] = adds.filter((label) => label === 'TRASH' || label === 'SPAM')
  const skips = removes.includes('INBOX')
  const parts = [
    ...adds.filter((label) => !binned.includes(label)).map((label) => `label ${label}`),
    ...binned.map((label) => (label === 'TRASH' ? 'move to trash' : 'mark as spam')),
    skips ? 'skip the inbox' : null,
    ...removes.filter((label) => label !== 'INBOX').map((label) => `remove ${label}`),
  ]
  const hides = [
    binned.length > 0 ? 'Matching mail goes out of sight' : '',
    skips ? 'Matching mail skips the inbox' : '',
  ]
  return { parts: parts.filter((one): one is string => one !== null), hides: hides.filter((one) => one !== '') }
}

/** A new filter in words: what it matches and does, in the warning tone when it hides mail. */
function plainFilter(input: Record<string, unknown>): RequestPlain {
  const criteria = isRecord(input.criteria) ? criteriaOf(input.criteria) : []
  const action = filterAction(isRecord(input.action) ? input.action : {})
  const what = criteria.length === 0 ? 'every message' : criteria.join(', ')
  const does = action.parts.length === 0 ? 'nothing' : action.parts.join(', ')
  const note = ['Applies to mail that arrives from now on', ...action.hides].join('. ')
  return base(`Create a filter: ${what}; then ${does}`, note, action.hides.length > 0)
}

const base = (text: string, note: string | null, warn: boolean): RequestPlain => ({
  actions: [{ text, title: null, quoted: false }],
  note,
  warn,
  quick: !warn,
  message: null,
  sends: false,
  edit: null,
  email: null,
  others: 0,
  steps: null,
  accounted: true,
})

const VERB_TEXT: Partial<Record<GmailVerb, (what: string) => string>> = {
  trash: (what) => `Move ${what} to trash`,
  untrash: (what) => `Take ${what} out of trash`,
  spam: (what) => `Mark ${what} as spam`,
  unspam: (what) => `Mark ${what} as not spam`,
}

/** A label change in words: the labels by their ids, since Seti does not read their names. */
function labelText(verb: GmailVerb, what: string, input: Record<string, unknown>): string {
  const adds = words(verb === 'relabel' ? input.addLabelIds : input.labelIds)
  const removes = words(verb === 'relabel' ? input.removeLabelIds : [])
  if (verb === 'unlabel') {
    return `Remove ${adds.join(', ')} from ${what}`
  }
  const parts = [
    adds.length > 0 ? `add ${adds.join(', ')}` : '',
    removes.length > 0 ? `remove ${removes.join(', ')}` : '',
  ]
  return verb === 'label'
    ? `Label ${what}: ${adds.join(', ')}`
    : `Change ${what}'s labels: ${parts.filter(Boolean).join(', ')}`
}

/** What a move or label call acts on, named by an earlier read in the turn when there was one. */
function targetOf(input: Record<string, unknown>, look: GmailLookup) {
  const id = typeof input.messageId === 'string' ? input.messageId : null
  const seen = id === null ? null : look.message(id)
  const what = id === null ? 'a thread' : 'a message'
  const subject = seen?.subject ?? null
  const from = seen?.from ?? null
  if (subject === null) {
    return { what, note: null }
  }
  const sender = from === null ? '' : ` from ${senderOf(from).shown}`
  return { what, note: `${quotedOf(subject, 120) ?? ''}${sender}` }
}

function plainMove(verb: GmailVerb, input: Record<string, unknown>, look: GmailLookup): RequestPlain {
  const { what, note } = targetOf(input, look)
  const option = input.labelOption === 'TRASH' ? 'trash' : 'spam'
  const moved = verb === 'sensitive' ? option : verb
  const say = VERB_TEXT[moved]
  return base(say === undefined ? labelText(verb, what, input) : say(what), note, false)
}

/**
 * A call of Gmail's own server in plain words: an email as it reads, a filter, a move to trash or
 * spam, or a label change; null for any other tool or one with an argument its schema lacks.
 */
export function plainGmail(tool: string, input: Record<string, unknown>, look: GmailLookup): RequestPlain | null {
  const name = gmailTool(tool)
  const spec = name === undefined ? undefined : GMAIL_TOOLS[name]
  if (spec === undefined || !accountedGmail(spec.fields, input)) {
    return null
  }
  if (spec.verb === 'filter') {
    return plainFilter(input)
  }
  return plainEmail(spec, input, look) ?? plainMove(spec.verb, input, look)
}

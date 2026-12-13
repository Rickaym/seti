import {
  mcpToolName,
  messagingCallKind,
  modSendReading,
  oneLine,
  type MarkFields,
  type MessagingAdapter,
  type MessagingProfile,
  type ModSendReading,
  type SentPlace,
} from '@seti/shared'
import { errorText } from '../error-text.js'
import { oneLineName } from '../policy/plain-message.js'
import { readingOf, sentPlace, sortedWords, unread, type FieldsOrWhy, type Unread } from './field-reading.js'
import type { ModAdapterEntry } from './mod-adapters.js'

/** How long Seti waits for a mod's reading before it shows the call as written. */
export const MOD_READ_TIMEOUT_MS = 5000

/** How long a reading of the same call is kept, so the card, summary and follow ask once. */
const READ_KEPT_MS = 60_000
const READS_KEPT = 100

const kept = new Map<string, { at: number; found: Promise<FieldsOrWhy> }>()

/** The parts a reading names, as the field map a mark would give, in the words a refusal uses. */
const PARTS = [
  ['recipient', 'recipient', 'a recipient'],
  ['thread', 'thread', 'a thread'],
  ['subject', 'subject', 'a subject'],
  ['message', 'body', 'a message'],
] as const

type Taken = Set<string>

/** The argument whose value the part is, unused by another part; or why there is none. */
function argumentOf(
  input: Record<string, unknown>,
  matches: (value: unknown) => boolean,
  taken: Taken,
  what: string,
): { key: string } | Unread {
  const holding = Object.keys(input).filter((key) => matches(input[key]))
  const free = holding.find((key) => !taken.has(key))
  if (free !== undefined) {
    taken.add(free)
    return { key: free }
  }
  return holding.length === 0
    ? unread(`the mod names ${what} that is not the value of any argument of the call`)
    : unread(`the mod names one argument for two parts of the send`)
}

const sameList = (value: unknown, copies: readonly string[]) =>
  (Array.isArray(value) && value.length === copies.length && value.every((one, at) => one === copies[at])) ||
  (copies.length === 1 && value === copies[0])

/**
 * The arguments a mod's reading points at, each found by its value: a recipient, copies, thread,
 * subject or message that is not literally an argument of the call reads it as written.
 */
export function fieldsFromReading(input: Record<string, unknown>, reading: NonNullable<ModSendReading>): FieldsOrWhy {
  const fields: MarkFields = {}
  const taken: Taken = new Set()
  for (const [part, field, what] of PARTS) {
    const value = reading[part]
    if (value !== null) {
      const found = argumentOf(input, (held) => held === value, taken, what)
      if (!('key' in found)) {
        return found
      }
      fields[field] = found.key
    }
  }
  if (reading.copies.length > 0) {
    const found = argumentOf(input, (held) => sameList(held, reading.copies), taken, 'copies')
    if (!('key' in found)) {
      return found
    }
    fields.copies = found.key
  }
  return { fields, mail: reading.subject !== null }
}

/** Runs the mod's reading, at most MOD_READ_TIMEOUT_MS; a throw or a timeout is no reading. */
async function readWithin(entry: ModAdapterEntry, tool: string, input: Record<string, unknown>): Promise<unknown> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`no reading within ${String(MOD_READ_TIMEOUT_MS)} ms`))
    }, MOD_READ_TIMEOUT_MS)
  })
  try {
    return await Promise.race([entry.read({ tool, input: Object.freeze({ ...input }) }), late])
  } finally {
    clearTimeout(timer)
  }
}

/** The mod's reading of a call as checked arguments, or why the card shows it as written. */
async function readFields(entry: ModAdapterEntry, tool: string, input: Record<string, unknown>): Promise<FieldsOrWhy> {
  let value: unknown
  try {
    value = await readWithin(entry, mcpToolName(tool) ?? tool, input)
  } catch (e) {
    process.stderr.write(`messaging: ${entry.service} did not read ${tool}: ${oneLine(errorText(e)).slice(0, 200)}\n`)
    return unread(`the ${entry.modName} mod did not read it`)
  }
  const parsed = modSendReading.safeParse(value ?? null)
  if (!parsed.success) {
    return unread(`the ${entry.modName} mod's reading holds more than plain text values`)
  }
  return parsed.data === null
    ? unread(`the ${entry.modName} mod did not read it`)
    : fieldsFromReading(input, parsed.data)
}

/** The checked reading of a call, kept a minute so one request reads the mod once. */
async function modFields(entry: ModAdapterEntry, tool: string, input: Record<string, unknown>) {
  const key = `${entry.service}\n${tool}\n${JSON.stringify(input)}`
  const at = Date.now()
  const hit = kept.get(key)
  if (hit !== undefined && at - hit.at < READ_KEPT_MS) {
    return hit.found
  }
  const found = readFields(entry, tool, input)
  kept.set(key, { at, found })
  for (const old of kept.keys()) {
    if (kept.size <= READS_KEPT) {
      break
    }
    kept.delete(old)
  }
  return found
}

/** One line of a send the mod read, from the arguments its reading checked out to; else null. */
async function summaryOf(entry: ModAdapterEntry, tool: string, input: Record<string, unknown>) {
  if (messagingCallKind(entry.declared.tools, mcpToolName(tool) ?? '') !== 'send') {
    return null
  }
  const found = await modFields(entry, tool, input)
  const reading = 'fields' in found ? readingOf(input, found.fields, found.mail) : found
  if (!reading.read) {
    return null
  }
  const to = reading.recipients.map((one) => input[one.field]).find((value) => typeof value === 'string')
  const body = input[reading.body]
  return typeof to === 'string' && typeof body === 'string' ? `${oneLineName(to, 60)}: ${body}` : null
}

/** The profile of a mod's adapter: the mod's sorting, which only adds holds. */
const modProfile = (entry: ModAdapterEntry): MessagingProfile => ({
  service: entry.service,
  label: entry.declared.label,
  threadService: entry.declared.threads,
  proof:
    entry.declared.proof.kind === 'remote' ? { kind: 'remote', hosts: entry.declared.proof.hosts } : { kind: 'marked' },
  tools: entry.declared.tools,
  sortedBy: 'mod',
})

/**
 * Where a send of a mod's adapter put its message: only for a tool the mod sorted as a send, by
 * the arguments its reading checked out to, as a marked server's send is followed.
 */
export async function modSentIn(
  entry: ModAdapterEntry,
  call: { server: string; tool: string; input: Record<string, unknown>; result: string },
): Promise<SentPlace | null> {
  if (entry.declared.threads === null || messagingCallKind(entry.declared.tools, call.tool) !== 'send') {
    return null
  }
  const found = await modFields(entry, `mcp__${call.server}__${call.tool}`, call.input)
  return 'fields' in found ? sentPlace(entry.declared.threads, found.fields, call.input, call.result) : null
}

/**
 * The adapter of a mod's messaging service. Its reading only points at arguments of the call:
 * Seti shows each part from the arguments themselves, checks them as a mark's are, and holds
 * every send whatever the mod says. It never approves, never makes a call quick and sets no rule.
 */
export function modAdapter(entry: ModAdapterEntry): MessagingAdapter {
  const profile = modProfile(entry)
  const name = entry.modName
  const leads = {
    sorted: `The ${name} mod sorts this as a send`,
    unsorted: `The ${name} mod did not sort this tool, so it waits as a send`,
    unsortedDelete: `The ${name} mod did not sort this tool, and its name says it deletes, so it waits for you`,
    readBy: `read by the ${name} mod; each part shown is an argument of the call`,
  }
  return {
    ...profile,
    sendFields: () => ({ recipient: null, thread: null, body: null }),
    namesIn: () => [],
    display: (id, shown) => oneLineName(shown ?? id),
    words: async ({ tool, input }) =>
      sortedWords(profile, { tool, input }, leads, async () => modFields(entry, tool, input)),
    summary: async (tool, input) => summaryOf(entry, tool, input),
    sentIn: () => null,
  }
}

import { plainLine } from '@seti/shared'
import { cache } from '../redis.js'
import { redactSecrets } from '../scrub.js'

/** The longest title Seti shows for a followed thread. */
const TITLE_MAX = 80
/** How long a remembered subject outlives its last sighting, in Redis when Redis is on. */
const TITLE_TTL_S = 30 * 86_400
/** How often seeing a title again renews its time in Redis. */
const RENEW_MS = 86_400_000
/** The most subjects one process holds in memory, the least recently seen dropped first. */
const MEMORY_MAX = 2000
/** A word and a colon a subject starts with, such as `Re:` or `Fw[2]:`. */
const LEADING_MARK = /^([a-z]{2,4})(?:\[\d+\])?\s*:/i
/** The reply and forward marks mail clients write, in the languages they write them. */
const MAIL_MARKS = new Set(['re', 'fw', 'fwd', 'aw', 'wg', 'sv', 'vs', 'antw', 'tr', 'rv'])

/** A subject without the reply and forward marks at its start. */
function withoutMarks(subject: string): string {
  let rest = subject.trim()
  let found = LEADING_MARK.exec(rest)
  while (found !== null && MAIL_MARKS.has((found[1] ?? '').toLowerCase())) {
    rest = rest.slice(found[0].length).trimStart()
    found = LEADING_MARK.exec(rest)
  }
  return rest
}

/** Outside text as a title: one line, no hidden characters, secrets redacted, capped; else null. */
export function plainTitle(raw: string): string | null {
  const title = plainLine(redactSecrets(raw), TITLE_MAX).trim()
  return title === '' ? null : title
}

/** A mail subject as a thread's title, without the Re: and Fwd: marks replies add. */
export function mailTitle(raw: string): string | null {
  return plainTitle(withoutMarks(plainLine(raw, 400)))
}

/** Where a title came from: Gmail's own answer to a read, or a send the agent wrote. */
type TitleSource = 'read' | 'send'

interface Held {
  title: string
  from: TitleSource
  /** When Seti last wrote the title to Redis, in ms. */
  stored: number
}

/**
 * Subjects of followed Gmail threads, by lower-case thread id. Neither a follow's row nor a
 * stored update holds one; only the following agent's runtime session gets it, in its turn.
 */
const memory = new Map<string, Held>()

const keyOf = (thread: string) => `thread-title:gmail:${thread.toLowerCase()}`

const isHeld = (value: unknown): value is Omit<Held, 'stored'> =>
  typeof value === 'object' &&
  value !== null &&
  'title' in value &&
  typeof value.title === 'string' &&
  'from' in value &&
  (value.from === 'read' || value.from === 'send')

function hold(thread: string, held: Held): void {
  const key = thread.toLowerCase()
  memory.delete(key)
  memory.set(key, held)
  while (memory.size > MEMORY_MAX) {
    memory.delete(memory.keys().next().value ?? '')
  }
}

/** What Seti holds of these threads, from memory, else from Redis; an unknown thread is absent. */
async function heldOf(threads: readonly string[]): Promise<Map<string, Held>> {
  const found = new Map<string, Held>()
  const missing = [...new Set(threads)].filter((thread) => {
    const held = memory.get(thread.toLowerCase())
    if (held !== undefined) {
      found.set(thread, held)
    }
    return held === undefined
  })
  const cached = await cache.getMany<unknown>(missing.map(keyOf))
  missing.forEach((thread, index) => {
    const value = cached[index]
    if (isHeld(value)) {
      const held = { title: value.title, from: value.from, stored: Date.now() }
      hold(thread, held)
      found.set(thread, held)
    }
  })
  return found
}

async function store(thread: string, title: string, from: TitleSource): Promise<void> {
  hold(thread, { title, from, stored: Date.now() })
  await cache.set(keyOf(thread), { title, from }, TITLE_TTL_S)
}

/**
 * The subjects of followed Gmail threads (THR-17): kept in memory and, when Redis is on, there
 * too, so a restart keeps them; the Gmail reader fills them again on its next read.
 */
export const gmailTitles = {
  /**
   * Remembers the subject Gmail's answer to a read gave, over any subject a send gave; seeing it
   * again renews its time in Redis, at most once a day.
   */
  remember: async (thread: string, subject: string): Promise<void> => {
    const title = mailTitle(subject)
    const known = (await heldOf([thread])).get(thread)
    const fresh = known !== undefined && Date.now() - known.stored < RENEW_MS
    if (title !== null && !(fresh && known.title === title && known.from === 'read')) {
      await store(thread, title, 'read')
    }
  },
  /** Takes the subject of a send that started a thread, only while Seti knows no title for it. */
  offer: async (thread: string, subject: string): Promise<void> => {
    const title = mailTitle(subject)
    if (title !== null && !(await heldOf([thread])).has(thread)) {
      await store(thread, title, 'send')
    }
  },
  /** The titles Seti knows of these threads, by the ids as given; an unknown thread is absent. */
  of: async (threads: readonly string[]): Promise<Map<string, string>> =>
    new Map([...(await heldOf(threads))].map(([thread, held]) => [thread, held.title])),
  /** Forgets these threads' titles, in memory and in Redis. */
  forget: async (threads: readonly string[]): Promise<void> => {
    if (threads.length === 0) {
      return
    }
    threads.forEach((thread) => memory.delete(thread.toLowerCase()))
    await cache.del(...threads.map(keyOf))
  },
  /** The threads whose titles this process holds in memory. */
  held: (): string[] => [...memory.keys()],
}

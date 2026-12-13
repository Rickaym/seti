import type { MarkFields, McpTool, MessagingCallKind } from '@seti/shared'
import { mcpNameKind } from '../outward.js'
import { roleOf, snakeName, type DeclaredProperty } from '../policy/send-fields.js'
import { saysItSends } from '../policy/send-reading.js'

/** Name words that say a tool sends whatever else its name says, as `archive_and_send` does. */
export const SEND_VERBS: ReadonlySet<string> = new Set(['send', 'post', 'reply', 'respond', 'forward', 'notify', 'dm'])
/** Name words of a tool that changes only the user's own account: a draft, a label, the trash. */
const MANAGE_WORDS = new Set([
  'draft',
  'drafts',
  'label',
  'labels',
  'unlabel',
  'archive',
  'unarchive',
  'star',
  'unstar',
  'trash',
  'untrash',
  'spam',
  'mute',
  'unmute',
  'pin',
  'unpin',
  'mark',
  'snooze',
  'folder',
])
/** Name words of a tool that fetches the messages of one thread or chat. */
const THREAD_WORDS = new Set(['thread', 'threads', 'replies', 'history'])
/** Name words of the argument that names the message or thread a send answers. */
const THREAD_FIELD_WORDS = new Set(['thread', 'quoted', 'parent', 'reply'])

const wordsOf = (name: string) => snakeName(name).split('_')

const has = (words: readonly string[], set: ReadonlySet<string>) => words.some((word) => set.has(word))

/**
 * The kind Seti suggests for a tool of a server the user treats as a messaging service, by plain
 * matching of its name, description and annotations: a send when its name has a send verb, a
 * change of the account by its words, a send when its name or description otherwise says so, a
 * thread fetch or a read when its name or annotation says it only reads, and a send for anything
 * else, since an unclear tool waits for the user either way.
 */
export function suggestKind(
  tool: Pick<McpTool, 'name' | 'description' | 'read_only' | 'destructive'>,
): MessagingCallKind {
  const words = wordsOf(tool.name)
  if (has(words, SEND_VERBS)) {
    return 'send'
  }
  if (has(words, MANAGE_WORDS)) {
    return 'manage'
  }
  if (saysItSends(tool)) {
    return 'send'
  }
  const reads = (tool.read_only && !tool.destructive) || mcpNameKind(tool.name) === 'read'
  if (!reads) {
    return 'send'
  }
  return has(words, THREAD_WORDS) ? 'thread' : 'read'
}

const firstOf = (properties: readonly DeclaredProperty[], test: (property: DeclaredProperty) => boolean) =>
  properties.find(test)?.name

/**
 * The arguments Seti suggests for each part of a send, from the names and types the server's
 * tools declare: the message, its subject, the thread it answers, who gets it and the copies.
 */
export function suggestFields(properties: readonly DeclaredProperty[]): MarkFields {
  const thread = firstOf(properties, (property) => has(wordsOf(property.name), THREAD_FIELD_WORDS))
  const rest = properties.filter((property) => property.name !== thread)
  const found: [keyof MarkFields, string | undefined][] = [
    ['recipient', firstOf(rest, (property) => roleOf(property) === 'to')],
    ['thread', thread],
    ['body', firstOf(rest, (property) => roleOf(property) === 'body')],
    ['subject', firstOf(rest, (property) => roleOf(property) === 'subject')],
    ['copies', firstOf(rest, (property) => roleOf(property) === 'cc' || roleOf(property) === 'bcc')],
  ]
  return Object.fromEntries(found.filter(([, value]) => value !== undefined))
}

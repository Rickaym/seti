import type { MessagingService } from './mcp-recognised.js'
import type { RequestPlain } from './request-plain.js'

/**
 * How Seti proves an MCP server is a messaging service: by where it connects or what it runs,
 * never by its name, which anyone can give a server.
 */
export type ServerProof =
  /** A remote server at one of these https hosts; a host written `.example.com` covers subdomains. */
  | { kind: 'remote'; hosts: readonly string[] }
  /** A stdio server of the user's own config, run on the host, whose command line has a word. */
  | { kind: 'host_program'; words: readonly string[] }
  /** A server the user marked as theirs for this service. */
  | { kind: 'marked' }

/**
 * The service's tools by what they do, each pattern an exact tool name or one with `*` for any
 * run of characters, matched against the tool's own name without its `mcp__<server>__` prefix.
 */
export interface MessagingTools {
  /** Tools that put a message in front of people; every one is held, see MessagingAdapter. */
  send: readonly string[]
  /** Tools that only read the user's own messages, chats, contacts or files. */
  read: readonly string[]
  /** Tools that fetch the messages of one thread or chat. */
  thread: readonly string[]
  /** Tools that change only the user's own account, such as a draft, a label or the trash. */
  manage: readonly string[]
}

export type MessagingCallKind = keyof MessagingTools

/** What a send says, for the send card: where it goes, what it answers and the text it carries. */
export interface SendFields {
  /** The chat, channel or address the call names, as the call gives it. */
  recipient: string | null
  /** The thread or message it answers; null for a new message. */
  thread: string | null
  /** The argument holding the text the user may edit before it sends, and that text. */
  body: { field: string; text: string } | null
  /** A mail's subject line, for a service whose sends have one. */
  subject?: string
  /** Who else a mail goes to, Cc and Bcc, for a service whose sends have copies. */
  copies?: readonly string[]
  /** When a scheduled send posts, in seconds since 1970; absent for a send that posts now. */
  postAt?: number
}

/** Where a send that ended well put its message, so Seti follows the thread for replies. */
export interface SentPlace {
  /** The workspace the container is in, such as a Slack team's subdomain, for a service with one. */
  space?: string
  container: string
  thread: string
  message: string | null
  url: string | null
  /** The people the message answers or mentions, by the service's own ids. */
  addressees: readonly string[]
}

/** The service whose threads a send starts, which Seti's reply sources watch. */
export type ThreadService = 'slack' | 'whatsapp' | 'gmail'

/**
 * Who sorted a service's tools. Seti's own tables may read a tool as a read; the user's or a
 * mod's sorting only adds holds: a tool it names nowhere is a send, a read it names still counts
 * as a send when the tool declares one, Flow never takes its server as identified, and no call of
 * it is quick.
 */
export type SortedBy = 'seti' | 'user' | 'mod'

/** Whether the sorting came from the user or a mod, so it can only add holds. */
export const sortedOutsideSeti = (profile: Pick<MessagingProfile, 'sortedBy'>): boolean => profile.sortedBy !== 'seti'

/** What a messaging service is to Seti, as data: an install may give its own patterns. */
export interface MessagingProfile {
  service: MessagingService
  /** The service as people name it, such as WhatsApp. */
  label: string
  /** Where its sends' threads live: Slack for any server that posts to Slack; null for none. */
  threadService: ThreadService | null
  proof: ServerProof
  tools: MessagingTools
  sortedBy: SortedBy
}

/** A call as an adapter words it: the agent it came from, the full tool name and its arguments. */
export interface MessagingCall {
  taskId: string
  tool: string
  input: Record<string, unknown>
  /** The service Seti knows a server as, by its identity or the user's mark; absent, it knows none. */
  identify?: (server: string) => Promise<MessagingService | null>
}

/**
 * One messaging service behind Seti's seam. Every tool its `send` patterns name is a send, and a
 * send is always held for the user: its rules read as sends, a starter set reviews it, Flow never
 * lets it through, and nothing an adapter returns can mark a send otherwise or approve it.
 */
export interface MessagingAdapter extends MessagingProfile {
  /** Who, where and what a send says, each part null when the call does not give it. */
  sendFields: (input: Record<string, unknown>, tool: string) => SendFields
  /** The ids of the chats and people a call names, whose names Seti looks up for display. */
  namesIn: (input: Record<string, unknown>) => string[]
  /** How an id reads with the name Seti learned for it, else in a form that names no one. */
  display: (id: string, name: string | null) => string
  /** A call of a tool the patterns name in plain words, the send card included; null as written. */
  words: (call: MessagingCall) => Promise<RequestPlain | null>
  /** One line of a send for the request's summary, by the full tool name; null for its own text. */
  summary: (tool: string, input: Record<string, unknown>) => Promise<string | null>
  /** Where a send that ended well put its message; null when the result proves none. */
  sentIn: (tool: string, input: Record<string, unknown>, result: string) => SentPlace | null
}

/** Whether a tool name matches a pattern: exactly, or with each `*` standing for any run. */
export function toolMatches(pattern: string, tool: string): boolean {
  const parts = pattern.split('*')
  if (parts.length === 1) {
    return pattern === tool
  }
  const first = parts[0] ?? ''
  const last = parts.at(-1) ?? ''
  if (!tool.startsWith(first) || !tool.endsWith(last) || tool.length < first.length + last.length) {
    return false
  }
  let at = first.length
  for (const middle of parts.slice(1, -1)) {
    const found = tool.indexOf(middle, at)
    if (found === -1 || found + middle.length > tool.length - last.length) {
      return false
    }
    at = found + middle.length
  }
  return true
}

/** The tool's own name in an MCP tool name such as mcp__chat__send; undefined for any other. */
export function mcpToolName(tool: string): string | undefined {
  const [prefix, server, ...rest] = tool.split('__')
  return prefix === 'mcp' && server !== undefined ? rest.join('__') : undefined
}

/** What a tool of the service does by its patterns; a send wins over any other that also matches. */
export function messagingCallKind(tools: MessagingTools, tool: string): MessagingCallKind | null {
  const kinds: readonly MessagingCallKind[] = ['send', 'thread', 'read', 'manage']
  return kinds.find((kind) => tools[kind].some((pattern) => toolMatches(pattern, tool))) ?? null
}

/** What a tool does: by its patterns, else a send when the user or a mod left it unsorted. */
export function profileCallKind(profile: MessagingProfile, tool: string): MessagingCallKind | null {
  return messagingCallKind(profile.tools, tool) ?? (sortedOutsideSeti(profile) ? 'send' : null)
}

/** Whether a server's command line proves it runs the service's program. */
export function provesProgram(proof: ServerProof, commandLine: string): boolean {
  const line = commandLine.toLowerCase()
  return proof.kind === 'host_program' && proof.words.some((word) => word !== '' && line.includes(word.toLowerCase()))
}

/** Whether a remote server's https host proves it is the service. */
export function provesHost(proof: ServerProof, host: string | null): boolean {
  const name = host?.toLowerCase() ?? ''
  return (
    proof.kind === 'remote' &&
    name !== '' &&
    proof.hosts.some((one) => (one.startsWith('.') ? name.endsWith(one.toLowerCase()) : name === one.toLowerCase()))
  )
}

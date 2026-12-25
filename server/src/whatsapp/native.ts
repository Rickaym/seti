import os from 'node:os'
import { Worker } from 'node:worker_threads'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { hostedEntries } from '../mcp-host.js'
import { whatsappJid } from './jid.js'
import { localRequest, localToken, supportsNativeWhatsApp } from './local-install.js'

export { supportsNativeWhatsApp }
const jid = z.string().refine((value) => whatsappJid(value) !== null)
const sender = z.union([jid, z.literal('')]).default('')
const messageId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u)
const query = z.string().max(512)
const page = z.int().min(0).max(100000).default(0)
const last = z.boolean().default(true)
const context = z.int().min(0).max(50)
const date = z
  .string()
  .max(50)
  .refine((text) => Number.isFinite(Date.parse(text)))
const limit = z.int().min(1).max(200)

const tools = {
  search_contacts: ['Search contacts by name or number.', z.strictObject({ query })],
  get_contact: [
    'Look up a contact by number or JID.',
    z
      .strictObject({
        identifier: query.nullish(),
        phone_number: query.nullish(),
        phone: query.nullish(),
      })
      .refine((a) => Boolean(a.identifier ?? a.phone_number ?? a.phone)),
  ],
  list_chats: [
    'List WhatsApp chats and their read state.',
    z.strictObject({
      query: query.nullish(),
      limit: limit.default(50),
      page,
      include_last_message: last,
      sort_by: z.enum(['last_active', 'name']).default('last_active'),
    }),
  ],
  get_chat: ['Read one WhatsApp chat.', z.strictObject({ chat_jid: jid, include_last_message: last })],
  get_direct_chat_by_contact: ['Find a direct chat by phone number.', z.strictObject({ sender_phone_number: jid })],
  get_contact_chats: ['Find chats involving a contact.', z.strictObject({ jid, limit: limit.default(20), page })],
  get_last_interaction: ['Find the latest interaction with a contact.', z.strictObject({ jid })],
  list_messages: [
    'Search messages by date, sender, chat or text. Disable context for compact results.',
    z.strictObject({
      after: date.nullish(),
      before: date.nullish(),
      sender_phone_number: jid.nullish(),
      chat_jid: jid.nullish(),
      query: query.nullish(),
      limit: z.int().min(1).max(500).default(50),
      page,
      include_context: z.boolean().default(true),
      context_before: context.default(1),
      context_after: context.default(1),
      sort_by: z.enum(['newest', 'oldest']).default('newest'),
    }),
  ],
  get_message_context: [
    'Read a message and nearby messages in its chat.',
    z.strictObject({ message_id: messageId, before: context.default(5), after: context.default(5) }),
  ],
  send_message: [
    'Send a WhatsApp text or quoted reply. Use the exact recipient JID.',
    z.strictObject({
      recipient: jid,
      message: z.string().min(1).max(65536),
      quoted_message_id: z.union([messageId, z.literal('')]).default(''),
      quoted_sender_jid: sender,
      quoted_content: z.string().max(65536).default(''),
      mentions: z.array(jid).max(256).nullish(),
    }),
  ],
  send_reaction: [
    'React to a message. An empty emoji removes the reaction.',
    z.strictObject({
      recipient: jid,
      message_id: messageId,
      emoji: z.string().max(64),
      from_me: z.boolean().default(false),
      sender_jid: sender,
    }),
  ],
  mark_messages_read: [
    'Send WhatsApp read receipts for these messages.',
    z.strictObject({
      message_ids: z.array(messageId).min(1).max(500),
      chat_jid: jid,
      sender_jid: sender,
      timestamp: z.iso.datetime({ offset: true }).nullish(),
    }),
  ],
} as const

export const whatsappTools: Tool[] = Object.entries(tools).map(([name, [description, schema]]) => ({
  name,
  description,
  inputSchema: { ...z.toJSONSchema(schema, { io: 'input' }), type: 'object' } as Tool['inputSchema'],
}))

async function identity(name: string) {
  const entry = (await hostedEntries()).find((e) => e.name === name)
  if (entry && supportsNativeWhatsApp(entry)) {
    return localToken(entry)
  }
  return null
}

const writes = new Map<string, '/api/send' | '/api/react' | '/api/mark-read'>([
  ['send_message', '/api/send'],
  ['send_reaction', '/api/react'],
  ['mark_messages_read', '/api/mark-read'],
])

async function write(token: string, path: '/api/send' | '/api/react' | '/api/mark-read', args: unknown) {
  const response = await localRequest(token, { path, body: JSON.stringify(args) })
  if (!response.ok || response.body === null) {
    throw new Error('Bridge refused')
  }
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    bytes += next.value.length
    if (bytes > 16384) {
      await reader.cancel()
      throw new Error('Oversized bridge response')
    }
    chunks.push(next.value)
  }
  const success = path === '/api/react' ? z.object({ ok: z.literal(true) }) : z.object({ success: z.literal(true) })
  success.parse(JSON.parse(Buffer.concat(chunks).toString()))
  return JSON.stringify({ success: true, message: 'WhatsApp bridge confirmed the action.' })
}

let active = 0
/** SQLite scans and context expansion run off the server event loop, with a bounded lifetime. */
async function read(tool: string, args: unknown) {
  const worker = new Worker(new URL('./native-store.ts', import.meta.url), {
    workerData: { tool, args, home: os.homedir() },
    resourceLimits: { maxOldGenerationSizeMb: 96 },
    execArgv: [],
    env: {},
  })
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Read timed out'))
      }, 8000)
      worker.on('error', reject)
      worker.on('exit', () => {
        clearTimeout(timer)
        reject(new Error('Read stopped'))
      })
      worker.once('message', resolve)
    })
  } finally {
    await worker.terminate()
  }
}

const failed = (text: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text }] })

/** The host proxy enforces grants and approvals first. Never replay a failed write. */
export async function callWhatsApp(
  tool: string,
  args: Record<string, unknown>,
  server: string,
): Promise<CallToolResult> {
  if (!Object.hasOwn(tools, tool)) {
    return failed('Unknown WhatsApp tool.')
  }
  const input = tools[tool as keyof typeof tools][1].safeParse(args)
  if (!input.success) {
    return failed('Invalid WhatsApp arguments. Check the tool schema.')
  }
  if (active >= 4) {
    return failed('WhatsApp is busy. Try again shortly.')
  }
  active++
  const path = writes.get(tool)
  try {
    const token = await identity(server)
    if (token === null) {
      return failed('Enable the verified local WhatsApp bridge first.')
    }
    const text = path === undefined ? await read(tool, input.data) : await write(token, path, input.data)
    if ((await identity(server)) !== token) {
      throw new Error('Bridge changed')
    }
    return { content: [{ type: 'text', text }] }
  } catch {
    return failed(
      path === undefined
        ? 'Could not read the verified WhatsApp store. Check the bridge or narrow the search.'
        : 'WhatsApp could not confirm the action. Check the chat before retrying.',
    )
  } finally {
    active--
  }
}

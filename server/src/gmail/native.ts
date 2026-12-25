import { CallToolResultSchema, ToolSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { MAIL_SEND_REASONS } from '@seti/shared'
import { z } from 'zod'
import { callHash } from '../permission-grants.js'
import { mcpTokens } from '../sandbox-mcp.js'
import { replySchema } from './args.js'
import { answerNativeMail } from './delivery.js'
import { pinGmailLogin } from './grant.js'
import { MailFailure } from './message.js'
import { nativeLabels, nativeMessage, nativeSearch, nativeThread } from './native-reads.js'

const id = z.string().regex(/^[a-f0-9]{8,32}$/i)
const query = z.string().max(4096)
const messageFormat = z.literal('PLAIN_TEXT').optional()
const search = z.strictObject({
  query: query.optional(),
  q: query.optional(),
  pageToken: z.string().min(1).max(2048).optional(),
  maxResults: z.number().int().min(1).max(100).optional(),
  includeSpamTrash: z.boolean().optional(),
  labelIds: z.array(z.string().min(1).max(128)).max(32).optional(),
})
const schemas = {
  search_threads: search,
  get_message: z.strictObject({ messageId: id, messageFormat }),
  get_thread: z.strictObject({ threadId: id, messageFormat }),
  list_labels: z.strictObject({}),
  reply: replySchema.strict(),
}
type Name = keyof typeof schemas

function tool(name: Name, description: string): Tool {
  const schema = z.toJSONSchema(schemas[name], { io: 'input' })
  return ToolSchema.parse({
    name,
    description,
    inputSchema: { ...schema, type: 'object' },
    annotations: { readOnlyHint: name !== 'reply' },
  })
}

export const nativeGmailTools: Tool[] = [
  tool(
    'search_threads',
    'Search Gmail using Gmail search syntax in query. Returns thread IDs, snippets and a next page token. Use get_thread to read messages.',
  ),
  tool(
    'get_thread',
    'Read a Gmail thread by its hexadecimal ID, including plain text, recipients, labels and attachment metadata.',
  ),
  tool(
    'get_message',
    'Read one Gmail message by its hexadecimal Gmail ID. Use Gmail attachments to download its files.',
  ),
  tool('list_labels', 'List Gmail labels and their IDs.'),
  tool(
    'reply',
    'Request approval to reply to a message opened this turn. Use replyAll for the original participants and includeSignature for the account signature.',
  ),
]

const error = (text: string): CallToolResult => ({ content: [{ type: 'text', text }], isError: true })

async function read(name: Exclude<Name, 'reply'>, args: Record<string, unknown>, token: string) {
  switch (name) {
    case 'get_message':
      return nativeMessage(token, schemas.get_message.parse(args).messageId, fetch)
    case 'get_thread':
      return nativeThread(token, schemas.get_thread.parse(args).threadId, fetch)
    case 'search_threads':
      return nativeSearch(token, search.parse(args), fetch)
    case 'list_labels':
      return nativeLabels(token, fetch)
  }
}

/** The relay supplies the authorized server and task. Neither may come from tool arguments. */
export async function callNativeGmail(
  toolName: string,
  args: Record<string, unknown>,
  server: string,
  taskId: string,
): Promise<CallToolResult> {
  if (!Object.hasOwn(schemas, toolName)) {
    return error('Unknown Gmail tool.')
  }
  const name = toolName as Name
  if (
    !schemas[name].safeParse(args).success ||
    (name === 'search_threads' && args.query !== undefined && args.q !== undefined)
  ) {
    return error('Invalid Gmail arguments. Check the tool schema and Gmail IDs.')
  }
  try {
    const { token, login, verifyLogin } = await pinGmailLogin(mcpTokens, server)
    if (name === 'reply') {
      const result = await answerNativeMail(
        taskId,
        { tool: name, hash: callHash(name, args) },
        { server, key: login.key },
      )
      if (result.kind === 'answer') {
        return CallToolResultSchema.parse(result.result)
      }
      return error('Seti could not confirm a threaded reply. Check Sent before retrying.')
    }
    const value = await read(name, args, token)
    verifyLogin()
    return { content: [{ type: 'text', text: JSON.stringify(value) }] }
  } catch (e) {
    if (name === 'reply') {
      return error('Seti could not confirm a threaded reply. Check Sent before retrying.')
    }
    if (e instanceof MailFailure) {
      return error(
        e.reason === 'too_large'
          ? 'Gmail response too large. Open a single message instead.'
          : MAIL_SEND_REASONS[e.reason],
      )
    }
    return error('Seti could not read Gmail. Check the account sign-in and Gmail API access.')
  }
}

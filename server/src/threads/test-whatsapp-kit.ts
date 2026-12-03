import { projectClaude, type ChannelSecret, type ClaudeMessage, type WebhookChannelInfo } from '@seti/shared'
import { createApp } from '../app.js'
import { followSentThreads } from './follow.js'
import { api, data } from './test-slack-kit.js'

const app = createApp()
let delivered = 0

/** A generic webhook the WhatsApp bridge posts to, with the secret it sends as a bearer token. */
export async function bridgeWebhook(name: string): Promise<{ channel: WebhookChannelInfo; secret: string }> {
  const created = await data<ChannelSecret>(await api('POST', '/channels', { name, preset: 'generic' }))
  return { channel: created.channel, secret: created.secret ?? '' }
}

/** A message the bridge forwards, from someone else unless the fields say otherwise. */
export const bridgeMessage = (chat: string, fields: Record<string, unknown> = {}) => ({
  sender: '491709999999',
  senderName: 'Dana',
  content: 'Thursday works',
  chatJID: chat,
  isFromMe: false,
  isGroup: chat.endsWith('@g.us'),
  messageId: `3EB0${String(++delivered).padStart(16, '0')}`,
  ...fields,
})

/** One bridge delivery to the webhook; the HTTP answer's JSON. */
export async function post(
  hook: { channel: WebhookChannelInfo; secret: string },
  payload: object,
): Promise<{ status: string; reason: string }> {
  const res = await app.request(hook.channel.path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${hook.secret}` },
    body: JSON.stringify(payload),
  })
  return data<{ status: string; reason: string }>(res)
}

/** The agent sends with a WhatsApp MCP tool, and Seti ingests the call and its result. */
export async function agentMessages(
  taskId: string,
  recipient: string,
  {
    server = 'whatsapp',
    tool = 'send_message',
    result = '{"success": true, "message": "Message sent"}',
    input = {},
  } = {},
): Promise<void> {
  const id = `wa-${taskId}-${String(++delivered)}`
  const use = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        { type: 'tool_use', id, name: `mcp__${server}__${tool}`, input: { recipient, message: 'hi', ...input } },
      ],
    },
  }
  const done = {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: result }] },
  }
  await followSentThreads(taskId, projectClaude(use as unknown as ClaudeMessage))
  await followSentThreads(taskId, projectClaude(done as unknown as ClaudeMessage))
}

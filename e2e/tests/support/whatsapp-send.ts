import { createHmac, randomInt, randomUUID } from 'node:crypto'
import type { APIRequestContext } from '@playwright/test'
import type { MessagePage } from '@seti/shared'
import { apiData, expect } from './fixtures.js'
import { addHostServer, type HostServer } from './host-mcp.js'
import { newWebhook } from './public-address.js'

export const WHATSAPP_SEND = 'mcp__whatsapp__send_message'

/** A number no other test uses, so Seti has never seen it named. */
export const freshNumber = () => `90555${String(randomInt(10_000_000)).padStart(7, '0')}`

const LETTERS = 'bcdfghkmnpqstxz'

/** A contact name no other test uses, since two chats of one name lose Send on the notification. */
export const freshName = (first: string) =>
  `${first} ${Array.from({ length: 6 }, () => LETTERS.charAt(randomInt(LETTERS.length))).join('')}`

/** The WhatsApp bridge as Seti knows it: a host server named for the bridge, switched on. */
export async function pinBridge(request: APIRequestContext): Promise<HostServer> {
  const bridge = addHostServer('whatsapp')
  expect((await request.put('/api/mcp/host/whatsapp', { data: { on: true } })).ok()).toBe(true)
  return bridge
}

/** The bridge posts one message from the person at `number` to a signed webhook, naming the chat. */
export async function bridgeDelivers(
  request: APIRequestContext,
  baseURL: string,
  number: string,
  chatName: string,
): Promise<void> {
  const created = await newWebhook(request, `WhatsApp bridge ${randomUUID().slice(0, 6)}`)
  const body = JSON.stringify({
    sender: number,
    senderName: chatName.split(' ')[0],
    chatJID: `${number}@s.whatsapp.net`,
    chatName,
    isGroup: false,
    isFromMe: false,
    content: 'See you at 5',
    messageId: `3EB0${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`,
  })
  const signature = `sha256=${createHmac('sha256', created.secret ?? '')
    .update(body)
    .digest('hex')}`
  const sent = await fetch(new URL(created.channel.path, baseURL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-seti-signature': signature },
    body,
  })
  expect(sent.status).toBe(200)
}

/** How many times the stand-in agent's tool ran with this message, as its transcript says. */
export async function ranWith(request: APIRequestContext, taskId: string, input: object): Promise<number> {
  const { messages } = await apiData<MessagePage>(request, `/tasks/${taskId}/messages?limit=100`)
  const said = JSON.stringify(`ran with ${JSON.stringify(input)}`).slice(1, -1)
  return JSON.stringify(messages).split(said).length - 1
}

import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { NodeAsk } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { MailDeliver } from './egress-mail.js'
import { bodyOf } from './egress-send.js'
import { callHash } from './permission-grants.js'

const GMAIL = 'gmailmcp.googleapis.com'
const MESSAGE_ID = '18c0ffee00000001'
const REPLY = { messageId: MESSAGE_ID, body: 'Thanks, see you then.' }

let deliver: MailDeliver | undefined
let host = GMAIL
const asked: NodeAsk<'mail.deliver'>[] = []

/** A stand-in for the proxy's forward: what bodyOf leaves to send goes back as Google's answer. */
async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const target = { host, port: 443 }
  const plan = await bodyOf({ target, req, res }, [], { mailDeliver: deliver })
  if (plan === null) {
    return
  }
  const body = plan.kind === 'whole' ? plan.body.toString() : 'streamed'
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ forwarded: body }))
}

const server = http.createServer((req, res) => {
  void serve(req, res)
})
let port = 0

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve()
    })
  })
})

async function post(body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`http://127.0.0.1:${String(port)}/mcp/v1`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: (await res.json()) as Record<string, unknown> }
}

const call = (name: string, args: Record<string, unknown>, id: unknown = 7) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name, arguments: args },
})

const answering =
  (result: Record<string, unknown>): MailDeliver =>
  async (ask) => {
    asked.push(ask)
    return Promise.resolve({ kind: 'answer', result })
  }

describe('holding a Gmail reply in the proxy', () => {
  it('asks the control plane by the hash of the exact arguments and answers as the server', async () => {
    asked.length = 0
    host = GMAIL
    const result = { content: [{ type: 'text', text: '{"id":"1","threadId":"2"}' }], structuredContent: {} }
    deliver = answering(result)
    const reordered = { body: REPLY.body, messageId: MESSAGE_ID }
    const { status, json } = await post(call('reply', reordered, 'call-1'))
    expect(status).toBe(200)
    expect(json).toEqual({ jsonrpc: '2.0', id: 'call-1', result })
    expect(asked).toEqual([{ tool: 'reply', hash: callHash('reply', REPLY) }])
  })

  it('sends the request on unchanged when the control plane passes it', async () => {
    host = GMAIL
    deliver = async () => Promise.resolve({ kind: 'pass' })
    const request = call('send_message', { to: ['a@example.com'], replyThreadId: '18c0ffee000000aa', body: 'Hi' })
    const { json } = await post(request)
    expect(JSON.parse(String(json.forwarded))).toEqual(request)
  })

  it('answers a tool error, never Google, when the control plane cannot be asked', async () => {
    host = GMAIL
    deliver = async () => Promise.reject(new Error('link down'))
    const { status, json } = await post(call('reply', REPLY))
    expect(status).toBe(200)
    expect(json).toMatchObject({ id: 7, result: { isError: true } })
    expect(JSON.stringify(json)).toMatch(/Check Sent in Gmail/)
  })

  it('refuses a batch that holds a reply and lets any other batch through', async () => {
    host = GMAIL
    deliver = answering({})
    const refused = await post([call('reply', REPLY, 1), call('list_labels', {}, 2)])
    expect(refused.status).toBe(400)
    expect(refused.json).toMatchObject({ id: null, error: { code: -32600 } })
    const listed = await post([call('list_labels', {}, 1)])
    expect(listed.json).toHaveProperty('forwarded')
  })

  it('leaves every other call, a fresh send, a draft send and other hosts to the server', async () => {
    asked.length = 0
    deliver = answering({})
    host = GMAIL
    for (const one of [
      call('list_labels', {}),
      call('send_message', { to: ['a@example.com'], body: 'Hi' }),
      call('send_message', { replyToMessageId: MESSAGE_ID, draftId: 'r-1' }),
      call('reply', { messageId: 'not-an-id', body: 'x' }),
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    ]) {
      expect((await post(one)).json).toHaveProperty('forwarded')
    }
    host = 'mcp.example.test'
    expect((await post(call('reply', REPLY))).json).toHaveProperty('forwarded')
    expect(asked).toEqual([])
  })

  it('reads nothing of a request when no delivery is set', async () => {
    host = GMAIL
    deliver = undefined
    expect((await post(call('reply', REPLY))).json).toEqual({ forwarded: 'streamed' })
  })
})

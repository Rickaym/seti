import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { NodeAsk } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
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

async function post(
  body: unknown,
  type = 'application/json',
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`http://127.0.0.1:${String(port)}/mcp/v1`, {
    method: 'POST',
    headers: { 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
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

  it('rejects legacy pass responses without forwarding the reply', async () => {
    host = GMAIL
    deliver = async () => Promise.resolve({ kind: 'pass' })
    const request = call('send_message', { to: ['a@example.com'], replyThreadId: '18c0ffee000000aa', body: 'Hi' })
    const { json } = await post(request)
    expect(json).toMatchObject({ result: { isError: true } })
  })

  it('answers a tool error, never Google, when the control plane cannot be asked', async () => {
    host = GMAIL
    deliver = async () => Promise.reject(new Error('link down'))
    const { status, json } = await post(call('reply', REPLY))
    expect(status).toBe(200)
    expect(json).toMatchObject({ id: 7, result: { isError: true } })
    expect(JSON.stringify(json)).toMatch(/Check Sent in Gmail/)
  })

  it('rejects a batch that might contain a reply', async () => {
    asked.length = 0
    host = GMAIL
    deliver = answering({})
    const batch = await post([call('reply', REPLY, 1), call('list_labels', {}, 2)])
    expect(batch.status).toBe(400)
    expect(asked).toEqual([])
  })

  it('rejects arguments nested past the limit without hashing them', async () => {
    asked.length = 0
    host = GMAIL
    deliver = answering({})
    const deep = `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"reply","arguments":{"messageId":"${MESSAGE_ID}","x":${'['.repeat(20_000)}${']'.repeat(20_000)}}}}`
    const { status, json } = await post(deep)
    expect(status).toBe(400)
    expect(json).toHaveProperty('error')
    expect(asked).toEqual([])
  })

  it('reads a second reply while the first waits on the control plane, so each meets its ticket', async () => {
    asked.length = 0
    host = GMAIL
    expect((await post(call('reply', REPLY), 'text/plain')).status).toBe(400)
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    deliver = async (ask) => {
      asked.push(ask)
      await gate
      return { kind: 'pass' }
    }
    const first = post(call('reply', REPLY, 1))
    await expect.poll(() => asked.length).toBe(1)
    const second = post(call('reply', REPLY, 2))
    await expect.poll(() => asked.length).toBe(2)
    release()
    expect((await first).json).toMatchObject({ result: { isError: true } })
    expect((await second).json).toMatchObject({ result: { isError: true } })
  })

  it('never parses a body with more objects and arrays than a reply has, nor holds an odd id', async () => {
    asked.length = 0
    host = GMAIL
    deliver = answering({})
    const crowded = call('reply', { ...REPLY, x: Array.from({ length: 20_000 }, () => ({})) })
    expect((await post(crowded)).status).toBe(400)
    for (const id of [{ nested: [[1]] }, [1], true]) {
      expect((await post(call('reply', REPLY, id))).status).toBe(400)
    }
    expect(asked).toEqual([])
  })

  it('refuses a body slower than 30 seconds, rejecting concurrent bodies while it waits', async () => {
    asked.length = 0
    host = GMAIL
    deliver = answering({})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const slow = http.request({ host: '127.0.0.1', port, path: '/mcp/v1', method: 'POST' })
      slow.setHeader('content-type', 'application/json')
      const answered = new Promise<{ status: number; text: string }>((resolve) => {
        slow.on('response', (res) => {
          let text = ''
          res.on('data', (chunk: Buffer) => (text += chunk.toString()))
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, text })
          })
        })
      })
      slow.write('{"jsonrpc":"2.0","id":1,')
      await vi.waitFor(async () => {
        expect((await post(call('reply', REPLY))).status).toBe(400)
      })
      await vi.advanceTimersByTimeAsync(30_000)
      expect(await answered).toMatchObject({ status: 408, text: expect.stringMatching(/nothing was sent/) as string })
      slow.destroy()
    } finally {
      vi.useRealTimers()
    }
    expect((await post(call('reply', REPLY))).json).toEqual({ jsonrpc: '2.0', id: 7, result: {} })
  })

  it('leaves every other call, a fresh send and other hosts to the server', async () => {
    asked.length = 0
    deliver = answering({})
    host = GMAIL
    for (const one of [
      call('list_labels', {}),
      call('send_message', { to: ['a@example.com'], body: 'Hi' }),
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    ]) {
      expect((await post(one)).json).toHaveProperty('forwarded')
    }
    host = 'mcp.example.test'
    expect((await post(call('reply', REPLY))).json).toHaveProperty('forwarded')
    expect(asked).toEqual([])
  })

  it('blocks malformed replies and stored drafts whose threading cannot be verified', async () => {
    host = GMAIL
    deliver = answering({})
    for (const one of [
      call('send_message', { replyToMessageId: MESSAGE_ID, draftId: 'r-1' }),
      call('send_message', { draftId: 'r-1' }),
      call('reply', { messageId: 'not-an-id', body: 'x' }),
      call('send_message', { replyThreadId: 'invalid' }),
    ]) {
      expect((await post(one)).status).toBe(400)
    }
  })

  it('rejects replies when no delivery is set', async () => {
    host = GMAIL
    deliver = undefined
    expect((await post(call('reply', REPLY))).status).toBe(400)
  })
})

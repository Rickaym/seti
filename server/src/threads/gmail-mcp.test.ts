import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { callGmailTool, GmailReadError } from './gmail-mcp.js'
import { gmailMessage, gmailThread, NO_CONFIRMATION_TEXT, READ_CONFIRMATION } from './test-gmail-kit.js'

type Json = Record<string, unknown>
interface Reply {
  status?: number
  body: unknown
  sse?: boolean
}

/** A stand-in for Google's Gmail MCP server: answers each call with the next scripted reply. */
const replies: ((params: Json) => Reply)[] = []
const seen: { headers: http.IncomingHttpHeaders; params: Json }[] = []
let server: http.Server
let url: URL

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString()
    })
    req.on('end', () => {
      const params = (JSON.parse(raw) as { params: Json }).params
      seen.push({ headers: req.headers, params })
      const reply = replies.shift()?.(params) ?? { status: 500, body: {} }
      const text = JSON.stringify(reply.body)
      res.writeHead(reply.status ?? 200, {
        'content-type': reply.sse === true ? 'text/event-stream' : 'application/json',
      })
      res.end(reply.sse === true ? `event: message\ndata: ${text}\n\n` : text)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = new URL(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}/mcp/v1`)
})

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve()
    })
  })
})

const rpc = (result: Json) => ({ jsonrpc: '2.0', id: 1, result })
const call = async () => callGmailTool({ url, token: 'tok', name: 'get_thread', args: { threadId: 'abc' } })
const refusal = async () =>
  call().then(
    () => null,
    (e: unknown) => (e instanceof GmailReadError ? e.message : `other: ${String(e)}`),
  )

describe("Seti's Gmail MCP client", () => {
  it('confirms a read Google asks about with allow once, and returns the thread', async () => {
    seen.length = 0
    const thread = gmailThread('abc', [gmailMessage()])
    replies.push(
      () => ({ body: rpc({ resultType: 'input_required', inputRequests: READ_CONFIRMATION, requestState: 'st-1' }) }),
      () => ({
        body: rpc({ resultType: 'complete', content: [{ type: 'text', text: '{}' }], structuredContent: thread }),
      }),
    )
    expect(await call()).toEqual(thread)
    const [first, second] = seen
    expect(first?.headers).toMatchObject({ authorization: 'Bearer tok', 'mcp-protocol-version': '2026-07-28' })
    expect(first?.params._meta).toMatchObject({
      'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
    })
    expect(second?.params).toMatchObject({
      name: 'get_thread',
      arguments: { threadId: 'abc' },
      requestState: 'st-1',
      inputResponses: { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } } },
    })
  })

  it('reads an answer sent as a server-sent event, and JSON in text without structured content', async () => {
    replies.push(() => ({ sse: true, body: rpc({ content: [{ type: 'text', text: '{"id":"abc","messages":[]}' }] }) }))
    expect(await call()).toEqual({ id: 'abc', messages: [] })
  })

  it("says why a read failed, in Google's words without addresses", async () => {
    replies.push(() => ({ body: rpc({ isError: true, content: [{ type: 'text', text: NO_CONFIRMATION_TEXT }] }) }))
    expect(await refusal()).toMatch(/^Google's Gmail server could not get_thread: Action could not be completed/)
    replies.push(() => ({
      body: { jsonrpc: '2.0', id: 1, error: { code: -32021, message: 'No access for ops@example.org' } },
    }))
    expect(await refusal()).toBe("Google's Gmail server refused get_thread: No access for an address")
    replies.push(() => ({ status: 401, body: {} }))
    expect(await refusal()).toBe("Google refused the host's Gmail sign-in (HTTP 401); sign in again")
    replies.push(() => ({ body: rpc({ content: [{ type: 'text', text: 'Thread not found' }] }) }))
    expect(await refusal()).toBe("Google's answer to get_thread was not the JSON Seti reads")
  })

  it('answers no question but a plain confirmation, and never an always choice', async () => {
    const field = { title: 'Reason', type: 'string' }
    const asks = (properties: Json) => ({
      approval_choice: { method: 'elicitation/create', params: { mode: 'form', requestedSchema: { properties } } },
    })
    replies.push(() => ({ body: rpc({ resultType: 'input_required', inputRequests: asks({ reason: field }) }) }))
    expect(await refusal()).toBe('Google asked a question before get_thread that Seti does not answer for you')
    const always = { approval_choice: { type: 'string', enum: ['ALLOW_TOOL_ALWAYS', 'DENY_ONCE'] } }
    replies.push(() => ({ body: rpc({ resultType: 'input_required', inputRequests: asks(always) }) }))
    expect(await refusal()).toBe('Google asked a question before get_thread that Seti does not answer for you')
  })

  it('gives up when Google keeps asking', async () => {
    for (let round = 0; round < 3; round++) {
      replies.push(() => ({ body: rpc({ resultType: 'input_required', inputRequests: READ_CONFIRMATION }) }))
    }
    expect(await refusal()).toBe('Google kept asking for confirmation of get_thread')
  })
})

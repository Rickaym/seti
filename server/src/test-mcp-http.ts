import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { vi } from 'vitest'

type Json = Record<string, unknown>

/** One request the fake server took: its method, the tool a call named, and its bearer token. */
export interface FakeMcpCall {
  method: string
  tool: string | null
  auth: string | undefined
  args: unknown
  params: unknown
  /** The session id and protocol version headers the request carried. */
  session: string | undefined
  version: string | undefined
}

/** The session id a fake that needs a session hands out. */
export const FAKE_SESSION = 'fake-session-1'
/** The revision a fake that needs a session speaks. */
const SESSION_VERSION = '2025-06-18'

type Reply = (status: number, body: string, headers?: Record<string, string>) => void

const rpcError = (message: string) => JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message } })

/**
 * What a server of the older revisions says before a request goes through: it opens a session on
 * initialize and refuses any other request outside it, as the Python SDK's servers do.
 */
function sessionGate(method: string, req: http.IncomingMessage, reply: Reply, ended: string[]): boolean {
  if (req.method === 'DELETE') {
    ended.push(String(req.headers['mcp-session-id']))
    reply(200, '')
    return true
  }
  if (method === 'initialize') {
    const result = { protocolVersion: SESSION_VERSION, capabilities: { tools: {} }, serverInfo: { name: 'fake' } }
    reply(200, JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { 'mcp-session-id': FAKE_SESSION })
    return true
  }
  if (req.headers['mcp-session-id'] !== FAKE_SESSION) {
    reply(400, rpcError('Bad Request: Missing session ID'))
    return true
  }
  if (req.headers['mcp-protocol-version'] !== SESSION_VERSION) {
    reply(400, rpcError('Bad Request: Unsupported protocol version'))
    return true
  }
  if (method === 'notifications/initialized') {
    reply(202, '')
    return true
  }
  return false
}

/** A tool the fake lists, with the answer it gives; annotations as the listing carries them. */
export interface FakeMcpTool {
  name: string
  annotations?: Json
  /** The JSON-RPC result of a call, or a raw HTTP answer with its headers, or a delay first. */
  answer: (args: Json) => {
    result?: Json
    error?: Json
    status?: number
    headers?: Record<string, string>
    body?: string
    delayMs?: number
    /** Send the answer as an event and leave the stream open, as some servers do. */
    holdOpen?: boolean
  }
}

interface Rpc {
  method: string
  params: { name?: string; arguments?: Json }
}
type FakeAnswer = ReturnType<FakeMcpTool['answer']>

const header = (req: http.IncomingMessage, name: string) => {
  const value = req.headers[name]
  return typeof value === 'string' ? value : undefined
}

/** The request as JSON-RPC, noted with its headers; a DELETE carries no body. */
function noteCall(raw: string, req: http.IncomingMessage, calls: FakeMcpCall[]): Rpc {
  const rpc = (raw === '' ? { method: req.method ?? '', params: {} } : JSON.parse(raw)) as Rpc
  calls.push({
    method: rpc.method,
    tool: rpc.method === 'tools/call' ? (rpc.params.name ?? null) : null,
    auth: req.headers.authorization,
    args: rpc.params.arguments,
    params: rpc.params,
    session: header(req, 'mcp-session-id'),
    version: header(req, 'mcp-protocol-version'),
  })
  return rpc
}

/** Sends a tool's answer: whole, late, or as an event on a stream left open. */
function answerTool(
  res: http.ServerResponse,
  answer: FakeAnswer,
  reply: (res: http.ServerResponse, status: number, body: string, headers?: Record<string, string>) => void,
) {
  const body = answer.body ?? JSON.stringify({ jsonrpc: '2.0', id: 1, ...answer })
  if (answer.holdOpen === true) {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(`event: message\ndata: ${body}\n\n`)
    return
  }
  setTimeout(() => {
    reply(res, answer.status ?? 200, body, answer.headers)
  }, answer.delayMs ?? 0)
}

/**
 * A remote MCP server over HTTP, as Google's servers speak it: one JSON-RPC request per POST,
 * no session. With `session`, it speaks the older revisions instead and answers only inside a
 * session it opened. It lists its tools with their annotations and notes every request it takes.
 */
export async function startFakeMcp(
  tools: readonly FakeMcpTool[],
  options: { session?: boolean; refuse?: (method: string) => number | null } = {},
) {
  const calls: FakeMcpCall[] = []
  const ended: string[] = []
  const reply = (res: http.ServerResponse, status: number, body: string, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(body)
  }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString()
    })
    req.on('end', () => {
      const rpc = noteCall(raw, req, calls)
      const tool = rpc.method === 'tools/call' ? (rpc.params.name ?? null) : null
      const send: Reply = (status, body, extra) => {
        reply(res, status, body, extra)
      }
      const refused = options.refuse?.(rpc.method) ?? null
      if (refused !== null) {
        reply(res, refused, rpcError('refused'))
        return
      }
      if (options.session === true && sessionGate(rpc.method, req, send, ended)) {
        return
      }
      if (rpc.method === 'tools/list') {
        const listed = tools.map(({ name, annotations }) => ({ name, inputSchema: { type: 'object' }, annotations }))
        reply(res, 200, JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: listed } }))
        return
      }
      answerTool(res, tools.find((entry) => entry.name === tool)?.answer(rpc.params.arguments ?? {}) ?? {}, reply)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${String(port)}/mcp/v1`,
    calls,
    ended,
    close: async () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => {
          resolve()
        })
      }),
  }
}

/**
 * Sends fetches for an HTTPS origin to a fake that serves plain HTTP on loopback, as if it were
 * that origin, and notes every URL fetched, so a test sees each request Seti makes.
 */
export function serveOriginFrom(origin: string, fakeUrl: () => string): string[] {
  const real = globalThis.fetch
  const fetched: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    fetched.push(url.href)
    if (url.origin !== origin) {
      return real(input, init)
    }
    return real(new URL(`${url.pathname}${url.search}`, new URL(fakeUrl()).origin), init)
  })
  return fetched
}

import http from 'node:http'
import type { AddressInfo } from 'node:net'

type Json = Record<string, unknown>

/** One request the fake server took: its method, the tool a call named, and its bearer token. */
export interface FakeMcpCall {
  method: string
  tool: string | null
  auth: string | undefined
  args: unknown
}

/** A tool the fake lists, with the answer it gives; annotations as the listing carries them. */
export interface FakeMcpTool {
  name: string
  annotations?: Json
  /** The JSON-RPC result of a call, or a raw HTTP answer, or a delay before the result. */
  answer: (args: Json) => { result?: Json; error?: Json; status?: number; body?: string; delayMs?: number }
}

/**
 * A remote MCP server over HTTP, as Google's servers speak it: one JSON-RPC request per POST,
 * no session. It lists its tools with their annotations and notes every request it takes.
 */
export async function startFakeMcp(tools: readonly FakeMcpTool[]) {
  const calls: FakeMcpCall[] = []
  const reply = (res: http.ServerResponse, status: number, body: string) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(body)
  }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString()
    })
    req.on('end', () => {
      const rpc = JSON.parse(raw) as { method: string; params: { name?: string; arguments?: Json } }
      const tool = rpc.method === 'tools/call' ? (rpc.params.name ?? null) : null
      calls.push({ method: rpc.method, tool, auth: req.headers.authorization, args: rpc.params.arguments })
      if (rpc.method === 'tools/list') {
        const listed = tools.map(({ name, annotations }) => ({ name, inputSchema: { type: 'object' }, annotations }))
        reply(res, 200, JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: listed } }))
        return
      }
      const answer = tools.find((entry) => entry.name === tool)?.answer(rpc.params.arguments ?? {}) ?? {}
      const body = answer.body ?? JSON.stringify({ jsonrpc: '2.0', id: 1, ...answer })
      setTimeout(() => {
        reply(res, answer.status ?? 200, body)
      }, answer.delayMs ?? 0)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${String(port)}/mcp/v1`,
    calls,
    close: async () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => {
          resolve()
        })
      }),
  }
}

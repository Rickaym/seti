import { isRecord } from '@seti/shared'
import { redactSecrets } from './scrub.js'

/** The MCP version Seti's own server-side reads speak: one request per call, with no session. */
export const MCP_PROTOCOL = '2026-07-28'

const REASON_MAX = 200

type Json = Record<string, unknown>

/** A server's own words, without addresses or secrets, short enough for one line. */
export const plainReason = (text: string) =>
  redactSecrets(
    text
      .split(/\s+/)
      .filter((word) => word !== '')
      .map((word) => (word.includes('@') ? 'an address' : word))
      .join(' '),
  ).slice(0, REASON_MAX)

/** A session of a server that speaks the older MCP revisions: its id, if any, and version. */
export interface McpSession {
  id: string | null
  version: string
}

/** One JSON-RPC request to a remote MCP server, made with the host's token for it. */
export interface McpRequest {
  url: URL
  token: string
  method: 'tools/call' | 'tools/list' | 'initialize' | 'notifications/initialized'
  /** The tool a call names, sent as the mcp-name header too. */
  name?: string
  params: Json
  timeoutMs: number
  /** The most the answer's body may hold; none when left out. */
  maxBytes?: number
  /** Refuse a redirect rather than follow it. */
  noRedirects?: boolean
  /** The session an older server opened; stateless when left out. */
  session?: McpSession
}

/** What the server answered, sorted so each caller words its own refusal. */
export type McpAnswer =
  | { kind: 'result'; result: Json; sessionId: string | null }
  | { kind: 'signed-out'; status: number }
  | { kind: 'status'; status: number }
  | { kind: 'error'; message: string }
  | { kind: 'none' }
  | { kind: 'too-large' }

/** The JSON-RPC message of a response, sent as JSON or as the data of a server-sent event. */
function rpcOf(text: string): Json | null {
  const bodies = text.trimStart().startsWith('{')
    ? [text]
    : text.split('\n').flatMap((line) => (line.startsWith('data:') ? [line.slice(5)] : []))
  for (const body of bodies) {
    try {
      const parsed: unknown = JSON.parse(body)
      if (isRecord(parsed) && ('result' in parsed || 'error' in parsed)) {
        return parsed
      }
    } catch {
      continue
    }
  }
  return null
}

/** Whether the complete lines of an event stream already hold the answer, so reading can stop. */
const answered = (text: string) => rpcOf(text.slice(0, text.lastIndexOf('\n') + 1)) !== null

/**
 * The body as text, or null once it passes `max` bytes, read no further than that. An event
 * stream is read only until its answer arrives, since a server may leave it open after.
 */
async function cappedText(res: Response, max = Infinity): Promise<string | null> {
  if (Number(res.headers.get('content-length') ?? 0) > max) {
    await res.body?.cancel()
    return null
  }
  const body = res.body as ReadableStream<Uint8Array> | null
  if (body === null) {
    return ''
  }
  const stream = (res.headers.get('content-type') ?? '').includes('text/event-stream')
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength
    if (size > max) {
      await reader.cancel()
      return null
    }
    chunks.push(read.value)
    if (stream && answered(Buffer.concat(chunks).toString('utf8'))) {
      await reader.cancel()
      break
    }
  }
  return Buffer.concat(chunks).toString('utf8')
}

function headersOf(request: Pick<McpRequest, 'token' | 'session'>): Record<string, string> {
  const id = request.session?.id ?? null
  return {
    authorization: `Bearer ${request.token}`,
    'mcp-protocol-version': request.session?.version ?? MCP_PROTOCOL,
    ...(id === null ? {} : { 'mcp-session-id': id }),
  }
}

/** Ends a session an older server opened; a server that keeps none may refuse, which is fine. */
export async function endMcpSession(request: Pick<McpRequest, 'url' | 'token' | 'session' | 'timeoutMs'>) {
  const res = await fetch(request.url, {
    method: 'DELETE',
    headers: headersOf(request),
    signal: AbortSignal.timeout(request.timeoutMs),
    redirect: 'error',
  })
  await res.body?.cancel()
}

/** Sends one request and sorts the answer; a network failure or timeout throws as fetch does. */
export async function postMcp(request: McpRequest): Promise<McpAnswer> {
  const notice = request.method.startsWith('notifications/')
  const res = await fetch(request.url, {
    method: 'POST',
    headers: {
      ...headersOf(request),
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-method': request.method,
      ...(request.name === undefined ? {} : { 'mcp-name': request.name }),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      ...(notice ? {} : { id: 1 }),
      method: request.method,
      params: request.params,
    }),
    signal: AbortSignal.timeout(request.timeoutMs),
    redirect: request.noRedirects === true ? 'error' : 'follow',
  })
  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel()
    return { kind: 'signed-out', status: res.status }
  }
  if (!res.ok) {
    await res.body?.cancel()
    return { kind: 'status', status: res.status }
  }
  const text = await cappedText(res, request.maxBytes)
  if (text === null) {
    return { kind: 'too-large' }
  }
  const rpc = rpcOf(text)
  if (rpc !== null && isRecord(rpc.error)) {
    return { kind: 'error', message: String(rpc.error.message) }
  }
  return rpc === null || !isRecord(rpc.result)
    ? { kind: 'none' }
    : { kind: 'result', result: rpc.result, sessionId: res.headers.get('mcp-session-id') }
}

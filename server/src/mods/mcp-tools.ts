import { isRecord } from '@seti/shared'
import { HttpError } from '../http.js'
import { MCP_PROTOCOL, plainReason, postMcp, type McpAnswer, type McpRequest } from '../mcp-rpc.js'

type McpReadLimit =
  'argsBytes' | 'resultBytes' | 'listBytes' | 'listPages' | 'listTtlMs' | 'timeoutMs' | 'perMinute' | 'perHour'

/** The caps on one mod read through an MCP server; none is a setting. */
export const MCP_READ_LIMITS: Readonly<Record<McpReadLimit, number>> = {
  argsBytes: 16 * 1024,
  resultBytes: 256 * 1024,
  listBytes: 512 * 1024,
  listPages: 5,
  listTtlMs: 60_000,
  timeoutMs: 10_000,
  perMinute: 10,
  perHour: 120,
}

/**
 * Seti's client info and no client capabilities: no sampling, no elicitation and no roots, so a
 * server has nothing to ask back. Its questions get no answer, and the read is refused.
 */
const META = {
  'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL,
  'io.modelcontextprotocol/clientInfo': { name: 'seti-mod-reads', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
}

type Json = Record<string, unknown>

/** One server the user signed in to, as a read reaches it: its id, its URL and the user's token. */
export interface McpTarget {
  server: string
  url: URL
  token: string
  /** When the whole read must end, as epoch ms. */
  deadline: number
}

/** The token, wherever it shows up in text a mod or a log could read. */
export const withoutToken = (text: string, token: string) => (token === '' ? text : text.split(token).join('[token]'))

/** A server's words as a mod reads them: cleaned by plainReason, with the token cut out first. */
export const reasonOf = (text: string, token: string) => plainReason(withoutToken(text, token))

/** The refusal a mod gets for an answer that is not a result, never with the server's raw text. */
export function answerRefusal(answer: Exclude<McpAnswer, { kind: 'result' }>, target: McpTarget, what: string) {
  switch (answer.kind) {
    case 'signed-out':
      return new HttpError(409, `${target.server} refused your sign-in (HTTP ${String(answer.status)}); sign in again`)
    case 'status':
      return new HttpError(502, `${target.server} answered HTTP ${String(answer.status)} to ${what}`)
    case 'error':
      return new HttpError(502, `${target.server} refused ${what}: ${reasonOf(answer.message, target.token)}`)
    case 'too-large':
      return new HttpError(413, `The answer of ${target.server} to ${what} is over the mod read limit`)
    case 'none':
      return new HttpError(502, `${target.server} sent no answer to ${what}`)
  }
}

const isTimeout = (e: unknown) => e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')

/** Posts one request within the read's deadline; a network failure reads as Seti's own words. */
export async function postWithin(
  target: McpTarget,
  request: Pick<McpRequest, 'method' | 'name' | 'params' | 'maxBytes'>,
): Promise<McpAnswer> {
  const timeoutMs = target.deadline - Date.now()
  if (timeoutMs <= 0) {
    throw new HttpError(
      504,
      `${target.server} did not answer within ${String(MCP_READ_LIMITS.timeoutMs / 1000)} seconds`,
    )
  }
  try {
    return await postMcp({
      ...request,
      url: target.url,
      token: target.token,
      params: { ...request.params, _meta: META },
      timeoutMs,
      noRedirects: true,
    })
  } catch (e) {
    if (isTimeout(e)) {
      throw new HttpError(
        504,
        `${target.server} did not answer within ${String(MCP_READ_LIMITS.timeoutMs / 1000)} seconds`,
      )
    }
    throw new HttpError(502, `Seti could not reach ${target.server}`)
  }
}

/** What a server's own listing says of one tool. */
interface ToolMark {
  readOnly: boolean
  destructive: boolean
}

/** A tool with no annotations reads as neither read-only nor safe, so it is refused. */
function markOf(tool: Json): ToolMark {
  const notes = isRecord(tool.annotations) ? tool.annotations : {}
  return { readOnly: notes.readOnlyHint === true, destructive: notes.destructiveHint === true }
}

const listed = new Map<string, { at: number; tools: ReadonlyMap<string, ToolMark> }>()

/** One page of tools/list: its tools by name, and the cursor of the next page or null. */
async function listPage(target: McpTarget, cursor: string | null) {
  const answer = await postWithin(target, {
    method: 'tools/list',
    params: cursor === null ? {} : { cursor },
    maxBytes: MCP_READ_LIMITS.listBytes,
  })
  if (answer.kind !== 'result') {
    throw answerRefusal(answer, target, 'its tool list')
  }
  const tools = Array.isArray(answer.result.tools) ? (answer.result.tools as unknown[]) : []
  const entries = tools.flatMap((tool) =>
    isRecord(tool) && typeof tool.name === 'string' ? [[tool.name, markOf(tool)] as const] : [],
  )
  const next = answer.result.nextCursor
  return { entries, next: typeof next === 'string' && next !== '' ? next : null }
}

/** The server's tools by name, read from its own tools/list and kept for a minute per sign-in. */
export async function toolMarks(target: McpTarget, key: string): Promise<ReadonlyMap<string, ToolMark>> {
  const kept = listed.get(key)
  if (kept !== undefined && Date.now() - kept.at < MCP_READ_LIMITS.listTtlMs) {
    return kept.tools
  }
  const tools = new Map<string, ToolMark>()
  let cursor: string | null = null
  for (let page = 0; page < MCP_READ_LIMITS.listPages; page++) {
    const { entries, next }: Awaited<ReturnType<typeof listPage>> = await listPage(target, cursor)
    entries.forEach(([name, mark]) => tools.set(name, mark))
    cursor = next
    if (cursor === null) {
      break
    }
  }
  listed.set(key, { at: Date.now(), tools })
  return tools
}

/** Refuses a tool the server's own listing does not mark read-only, or marks destructive. */
export function refuseUnlessReadOnly(tools: ReadonlyMap<string, ToolMark>, server: string, tool: string): void {
  const mark = tools.get(tool)
  if (mark === undefined) {
    throw new HttpError(404, `${server} lists no tool ${tool}`)
  }
  if (!mark.readOnly) {
    throw new HttpError(403, `${server} does not mark ${tool} read-only, so mods cannot call it`)
  }
  if (mark.destructive) {
    throw new HttpError(403, `${server} marks ${tool} destructive, so mods cannot call it`)
  }
}

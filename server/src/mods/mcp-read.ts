import type { ModMcpApi, ModMcpResult } from '@seti/mod-api'
import { isRecord, MOD_ID } from '@seti/shared'
import { delegateAsked } from '../access.js'
import { HttpError } from '../http.js'
import { readHostConfig } from '../mcp-borrowed.js'
import { connectorUrl } from '../mcp-connector-list.js'
import { holdsToken } from '../mcp-oauth.js'
import { rateLimiter } from '../rate-limit.js'
import { mcpTokens } from '../sandbox-mcp.js'
import { modLogs } from '../store/mod-logic.js'
import { requireOp, type ModCall } from './capabilities.js'
import { endSession } from './mcp-session.js'
import {
  answerRefusal,
  MCP_READ_LIMITS,
  McpReadRefusal,
  postWithin,
  reasonOf,
  refuseUnlessReadOnly,
  toolMarks,
  withoutToken,
  type McpTarget,
} from './mcp-tools.js'
import { grantOf } from './scopes.js'

type Run = <T>(fn: () => Promise<T>) => Promise<T>
type Json = Record<string, unknown>

const trimSlash = (path: string) => (path.endsWith('/') ? path.slice(0, -1) : path)

const TOOL_NAME = /^[A-Za-z0-9_./-]{1,128}$/
const MINUTE_MS = 60_000
const perMinute = rateLimiter(MCP_READ_LIMITS.perMinute, MINUTE_MS)
const perHour = rateLimiter(MCP_READ_LIMITS.perHour, 60 * MINUTE_MS)

/** A plain copy of the arguments, checked for size, so nothing the mod holds changes after. */
function checkedArgs(args: unknown): Json {
  let text: string | undefined
  try {
    text = isRecord(args) ? JSON.stringify(args) : undefined
  } catch {
    text = undefined
  }
  if (text === undefined) {
    throw new McpReadRefusal(400, 'invalid', 'The arguments of an MCP tool are a JSON object')
  }
  if (Buffer.byteLength(text) > MCP_READ_LIMITS.argsBytes) {
    throw new McpReadRefusal(
      413,
      'invalid',
      `The arguments of an MCP tool are at most ${String(MCP_READ_LIMITS.argsBytes / 1024)} KB`,
    )
  }
  return JSON.parse(text) as Json
}

function takeRead(modId: string): void {
  if (perMinute.full(modId) || perHour.full(modId)) {
    throw new McpReadRefusal(
      429,
      'too-often',
      `The ${modId} mod reads through MCP sign-ins too often; it may read again later`,
    )
  }
  perMinute.take(modId)
  perHour.take(modId)
}

const sameUrl = (a: URL, b: URL) => a.origin === b.origin && trimSlash(a.pathname) === trimSlash(b.pathname)

const serversIn = (entry: unknown): unknown[] =>
  isRecord(entry) && isRecord(entry.mcpServers) ? Object.values(entry.mcpServers) : []

/** Whether the user added a server at `url` to their MCP servers, at any scope and under any name. */
function added(url: URL): boolean {
  const host = readHostConfig()
  const projects = isRecord(host.projects) ? Object.values(host.projects) : []
  return [host, ...projects]
    .flatMap(serversIn)
    .some(
      (entry) =>
        isRecord(entry) && typeof entry.url === 'string' && URL.canParse(entry.url) && sameUrl(new URL(entry.url), url),
    )
}

/**
 * The user's own sign-in to a connector: the host's HTTPS MCP login saved for exactly the URL the
 * connector list names, under any server name, which agents never hold. Reads go to that URL,
 * never one the login names.
 */
async function signedIn(server: string): Promise<{ target: McpTarget; key: string }> {
  const url = connectorUrl(server)
  if (url === null) {
    throw new McpReadRefusal(404, 'unknown-server', `Seti knows no MCP server ${server}`)
  }
  if (url.protocol !== 'https:') {
    throw new McpReadRefusal(409, 'unknown-server', `Seti reads ${server} only over HTTPS`)
  }
  const login = mcpTokens.logins().find((one) => holdsToken(one) && sameUrl(one.url, url))
  if (login === undefined) {
    throw added(url)
      ? new McpReadRefusal(409, 'signed-out', `You have not signed in to ${server}; sign in to it in Seti first`)
      : new McpReadRefusal(404, 'not-added', `No MCP server of yours is at the address of ${server}`)
  }
  const token = await mcpTokens.tokenFor(url, (one) => one.key === login.key)
  if (token === null) {
    throw new McpReadRefusal(409, 'signed-out', `Your sign-in to ${server} has lapsed; sign in to it again`)
  }
  const deadline = Date.now() + MCP_READ_LIMITS.timeoutMs
  return { target: { server, url, token, deadline }, key: login.key }
}

const firstText = (result: Json) => {
  const first: unknown = Array.isArray(result.content) ? (result.content as unknown[])[0] : undefined
  return isRecord(first) && typeof first.text === 'string' ? first.text : ''
}

/** The tool's answer as the mod gets it: content and structured content, with no token in it. */
function resultOf(result: Json, target: McpTarget, tool: string): ModMcpResult {
  if (result.resultType === 'input_required') {
    throw new McpReadRefusal(
      403,
      'asks',
      `${target.server} asked a question before ${tool}, which a mod read never answers`,
    )
  }
  if (result.isError === true) {
    throw new McpReadRefusal(
      502,
      'failed',
      `${target.server} could not ${tool}: ${reasonOf(firstText(result), target.token)}`,
    )
  }
  const content = Array.isArray(result.content) ? (result.content as unknown[]) : []
  const text = JSON.stringify({ content, structuredContent: result.structuredContent ?? null })
  return JSON.parse(withoutToken(text, target.token)) as ModMcpResult
}

async function readTool(call: ModCall, server: string, tool: string, args: unknown): Promise<ModMcpResult> {
  if (!grantOf(call, 'mcp.read').servers.includes(server)) {
    throw new McpReadRefusal(403, 'not-granted', `The mod ${call.modId} was not granted reads of ${server}`)
  }
  if (!TOOL_NAME.test(tool)) {
    throw new McpReadRefusal(400, 'invalid', 'A tool name is up to 128 letters, digits and . _ - /')
  }
  const checked = checkedArgs(args)
  takeRead(call.modId)
  const { target, key } = await signedIn(server)
  try {
    refuseUnlessReadOnly(await toolMarks(target, key), server, tool)
    const answer = await postWithin(target, {
      method: 'tools/call',
      name: tool,
      params: { name: tool, arguments: checked },
      maxBytes: MCP_READ_LIMITS.resultBytes,
    })
    if (answer.kind !== 'result') {
      throw answerRefusal(answer, target, tool)
    }
    return resultOf(answer.result, target, tool)
  } finally {
    await endSession(target)
  }
}

/** One read as the mod's log names it. */
interface Read {
  modId: string
  server: string
  tool: string
  started: number
}

/** The outcome in words a log may hold: the status, the reason and the server's HTTP status. */
const outcomeOf = (refusal: McpReadRefusal | null) => {
  if (refusal === null) {
    return 'ok'
  }
  const upstream = refusal.upstream === null ? '' : `, server HTTP ${String(refusal.upstream)}`
  return `refused with ${String(refusal.status)} (${refusal.reason}${upstream})`
}

/** The last outcome Seti's own log wrote per mod and server, so a lasting failure logs once. */
const lastLogged = new Map<string, string>()

/**
 * One line in the mod's log per read, and one in Seti's log when the outcome of a mod's reads of
 * a server changes: names, status and time, never arguments, answers or a server's words.
 */
async function logRead({ modId, server, tool, started }: Read, refusal: McpReadRefusal | null) {
  const named = MOD_ID.test(server) && server.length <= 40 ? server : 'a server it was not granted'
  const called = TOOL_NAME.test(tool) ? tool : 'a tool with an invalid name'
  const outcome = outcomeOf(refusal)
  const line = `Read ${called} on ${named}: ${outcome} in ${String(Date.now() - started)} ms`
  await modLogs.system(modId, line, refusal === null ? 'info' : 'warn')
  const key = `${modId} ${named}`
  if ((lastLogged.get(key) ?? 'ok') !== outcome) {
    lastLogged.set(key, outcome)
    process.stderr.write(`mods: ${modId} read ${called} on ${named}: ${outcome}\n`)
  }
}

/** Any failure of a read as a refusal with a reason; Seti's own guards keep their status. */
function refusalOf(e: unknown, server: string): McpReadRefusal {
  if (e instanceof McpReadRefusal) {
    return e
  }
  if (e instanceof HttpError) {
    return new McpReadRefusal(e.status, e.status === 403 ? 'not-granted' : 'failed', e.message)
  }
  return new McpReadRefusal(502, 'failed', `Seti could not read through ${server}`)
}

/**
 * The mcp.read capability. Only the mod's own code sets a read going for the user: one the EA,
 * an agent or a mod asked for, by the mod's route or command or an event, is refused.
 */
export function mcpApi(modId: string, run: Run): ModMcpApi {
  return {
    call: async (server, tool, args) => {
      const read: Read = { modId, server, tool, started: Date.now() }
      try {
        if (delegateAsked()) {
          throw new McpReadRefusal(
            403,
            'not-granted',
            `The ${modId} mod reads through your MCP sign-ins only for you, never for a delegate`,
          )
        }
        const result = await run(async () => readTool(requireOp('mcp.read'), server, tool, args))
        await logRead(read, null)
        return result
      } catch (e) {
        const refusal = refusalOf(e, server)
        await logRead(read, refusal)
        throw refusal
      }
    },
  }
}

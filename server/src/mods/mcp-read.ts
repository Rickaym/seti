import type { ModMcpApi, ModMcpResult } from '@seti/mod-api'
import { isRecord, MOD_ID } from '@seti/shared'
import { delegateAsked } from '../access.js'
import { HttpError } from '../http.js'
import { connectorUrl } from '../mcp-connector-list.js'
import { holdsToken } from '../mcp-oauth.js'
import { rateLimiter } from '../rate-limit.js'
import { mcpTokens } from '../sandbox-mcp.js'
import { modLogs } from '../store/mod-logic.js'
import { requireOp, type ModCall } from './capabilities.js'
import {
  answerRefusal,
  MCP_READ_LIMITS,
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
    throw new HttpError(400, 'The arguments of an MCP tool are a JSON object')
  }
  if (Buffer.byteLength(text) > MCP_READ_LIMITS.argsBytes) {
    throw new HttpError(413, `The arguments of an MCP tool are at most ${String(MCP_READ_LIMITS.argsBytes / 1024)} KB`)
  }
  return JSON.parse(text) as Json
}

function takeRead(modId: string): void {
  if (perMinute.full(modId) || perHour.full(modId)) {
    throw new HttpError(429, `The ${modId} mod reads through MCP sign-ins too often; it may read again later`)
  }
  perMinute.take(modId)
  perHour.take(modId)
}

const sameUrl = (a: URL, b: URL) => a.origin === b.origin && trimSlash(a.pathname) === trimSlash(b.pathname)

/**
 * The user's own sign-in to a connector: the host's HTTPS MCP login saved for exactly the URL the
 * connector list names, which agents never hold. Reads go to that URL, never one the login names.
 */
async function signedIn(server: string): Promise<{ target: McpTarget; key: string }> {
  const url = connectorUrl(server)
  if (url === null) {
    throw new HttpError(404, `Seti knows no MCP server ${server}`)
  }
  if (url.protocol !== 'https:') {
    throw new HttpError(409, `Seti reads ${server} only over HTTPS`)
  }
  const login = mcpTokens.logins().find((one) => holdsToken(one) && sameUrl(one.url, url))
  if (login === undefined) {
    throw new HttpError(409, `You have not signed in to ${server}; sign in to it in Seti first`)
  }
  const token = await mcpTokens.tokenFor(url, (one) => one.key === login.key)
  if (token === null) {
    throw new HttpError(409, `Your sign-in to ${server} has lapsed; sign in to it again`)
  }
  return { target: { server, url, token, deadline: Date.now() + MCP_READ_LIMITS.timeoutMs }, key: login.key }
}

const firstText = (result: Json) => {
  const first: unknown = Array.isArray(result.content) ? (result.content as unknown[])[0] : undefined
  return isRecord(first) && typeof first.text === 'string' ? first.text : ''
}

/** The tool's answer as the mod gets it: content and structured content, with no token in it. */
function resultOf(result: Json, target: McpTarget, tool: string): ModMcpResult {
  if (result.resultType === 'input_required') {
    throw new HttpError(403, `${target.server} asked a question before ${tool}, which a mod read never answers`)
  }
  if (result.isError === true) {
    throw new HttpError(502, `${target.server} could not ${tool}: ${reasonOf(firstText(result), target.token)}`)
  }
  const content = Array.isArray(result.content) ? (result.content as unknown[]) : []
  const text = JSON.stringify({ content, structuredContent: result.structuredContent ?? null })
  return JSON.parse(withoutToken(text, target.token)) as ModMcpResult
}

async function readTool(call: ModCall, server: string, tool: string, args: unknown): Promise<ModMcpResult> {
  if (!grantOf(call, 'mcp.read').servers.includes(server)) {
    throw new HttpError(403, `The mod ${call.modId} was not granted reads of ${server}`)
  }
  if (!TOOL_NAME.test(tool)) {
    throw new HttpError(400, 'A tool name is up to 128 letters, digits and . _ - /')
  }
  const checked = checkedArgs(args)
  takeRead(call.modId)
  const { target, key } = await signedIn(server)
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
}

/** One read as the mod's log names it. */
interface Read {
  modId: string
  server: string
  tool: string
  started: number
}

/** One line in the mod's log per read: names, outcome and time, never arguments or answers. */
async function logRead({ modId, server, tool, started }: Read, outcome: string) {
  const named = MOD_ID.test(server) && server.length <= 40 ? server : 'a server it was not granted'
  const called = TOOL_NAME.test(tool) ? tool : 'a tool with an invalid name'
  const line = `Read ${called} on ${named}: ${outcome} in ${String(Date.now() - started)} ms`
  await modLogs.system(modId, line, outcome === 'ok' ? 'info' : 'warn')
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
          throw new HttpError(
            403,
            `The ${modId} mod reads through your MCP sign-ins only for you, never for a delegate`,
          )
        }
        const result = await run(async () => readTool(requireOp('mcp.read'), server, tool, args))
        await logRead(read, 'ok')
        return result
      } catch (e) {
        const refusal = e instanceof HttpError ? e : new HttpError(502, `Seti could not read through ${server}`)
        await logRead(read, `refused with ${String(refusal.status)}`)
        throw refusal
      }
    },
  }
}

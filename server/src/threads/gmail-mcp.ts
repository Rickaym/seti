import { isRecord } from '@seti/shared'
import { elicitForm } from '../elicitation-form.js'
import { MCP_PROTOCOL, plainReason, postMcp } from '../mcp-rpc.js'

const CLIENT = { name: 'seti-mail-replies', version: '1.0.0' }
const META = {
  'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL,
  'io.modelcontextprotocol/clientInfo': CLIENT,
  'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
}
const ROUNDS = 3
const CALL_MS = 30_000

/** Why Seti could not read a Gmail thread, in words the card, the follow and the agent show. */
export class GmailReadError extends Error {}

/** One tool call to a Gmail MCP server with the host's token. */
export interface GmailCall {
  url: URL
  token: string
  name: string
  args: Record<string, unknown>
}

type Json = Record<string, unknown>

async function post(call: GmailCall, extra: Json): Promise<Json> {
  const answer = await postMcp({
    url: call.url,
    token: call.token,
    method: 'tools/call',
    name: call.name,
    params: { name: call.name, arguments: call.args, ...extra, _meta: META },
    timeoutMs: CALL_MS,
  })
  switch (answer.kind) {
    case 'result':
      return answer.result
    case 'signed-out':
      throw new GmailReadError(`Google refused the host's Gmail sign-in (HTTP ${String(answer.status)}); sign in again`)
    case 'status':
      throw new GmailReadError(`Google's Gmail server answered HTTP ${String(answer.status)}`)
    case 'error':
      throw new GmailReadError(`Google's Gmail server refused ${call.name}: ${plainReason(answer.message)}`)
    case 'none':
    case 'too-large':
      throw new GmailReadError(`Google's Gmail server sent no answer to ${call.name}`)
  }
}

/**
 * Seti's answer to each question Google asks before a read: the allow-once choice of a plain
 * confirmation, since the user's Mail replies switch is their yes to reading followed threads.
 */
function answersOf(requests: unknown, tool: string): Json {
  const answers: Json = {}
  for (const [key, request] of Object.entries(isRecord(requests) ? requests : {})) {
    const params = isRecord(request) && request.method === 'elicitation/create' ? request.params : null
    const form = isRecord(params)
      ? elicitForm({
          server: 'gmail',
          message: '',
          mode: params.mode === 'url' ? 'url' : 'form',
          schema: isRecord(params.requestedSchema) ? params.requestedSchema : null,
          calls: [],
        })
      : null
    if (form?.kind !== 'confirm' || form.field === null || typeof form.yes !== 'string') {
      throw new GmailReadError(`Google asked a question before ${tool} that Seti does not answer for you`)
    }
    answers[key] = { action: 'accept', content: { [form.field]: form.yes } }
  }
  return answers
}

const textOf = (result: Json) => {
  const first: unknown = Array.isArray(result.content) ? (result.content as unknown[])[0] : undefined
  return isRecord(first) && typeof first.text === 'string' ? first.text : ''
}

function answerOf(result: Json, tool: string): unknown {
  if (result.isError === true) {
    throw new GmailReadError(`Google's Gmail server could not ${tool}: ${plainReason(textOf(result))}`)
  }
  if (result.structuredContent !== undefined) {
    return result.structuredContent
  }
  try {
    return JSON.parse(textOf(result)) as unknown
  } catch {
    throw new GmailReadError(`Google's answer to ${tool} was not the JSON Seti reads`)
  }
}

/** Calls one tool, confirming the reads Google asks about, and returns its JSON answer. */
export async function callGmailTool(call: GmailCall): Promise<unknown> {
  let extra: Json = {}
  for (let round = 0; round < ROUNDS; round++) {
    const result = await post(call, extra)
    if (result.resultType !== 'input_required') {
      return answerOf(result, call.name)
    }
    extra = { inputResponses: answersOf(result.inputRequests, call.name), requestState: result.requestState }
  }
  throw new GmailReadError(`Google kept asking for confirmation of ${call.name}`)
}

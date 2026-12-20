import { elicitationCall, projectCodex, type ToolCall } from '@seti/shared'
import { z } from 'zod'

/** How Seti answers a call Codex asks about: run it, or refuse it with a reason the model reads. */
type CodexVerdict = { allow: true; input?: Record<string, unknown> } | { allow: false; message: string }

/** Seti's decision on one call, until the signal aborts because Codex no longer waits. */
export type CodexDecide = (call: ToolCall, signal: AbortSignal) => Promise<CodexVerdict>

const commandRequest = z.looseObject({
  itemId: z.string(),
  kind: z.string().optional(),
  command: z.string().nullish(),
  cwd: z.string().nullish(),
  reason: z.string().nullish(),
  commandActions: z.array(z.looseObject({ command: z.string() })).nullish(),
})

const fileRequest = z.looseObject({ itemId: z.string() })

const mcpRequest = z.looseObject({
  serverName: z.string(),
  _meta: z.looseObject({ codex_approval_kind: z.string(), tool_name: z.string(), tool_params: z.unknown() }),
})

const approvalKind = z.looseObject({ _meta: z.looseObject({ codex_approval_kind: z.string() }) })

/** A question the MCP server itself asks during a call, as Codex hands it on. */
const serverQuestion = z.looseObject({
  serverName: z.string(),
  mode: z.enum(['form', 'url']),
  message: z.string(),
  requestedSchema: z.record(z.string(), z.unknown()).nullish(),
  url: z.string().nullish(),
})

const questionRequest = z.looseObject({
  itemId: z.string(),
  questions: z.array(z.looseObject({ id: z.string(), question: z.string(), header: z.string().nullish() })),
})

/** A request Seti answers, as a call to decide and the reply each verdict makes. */
export interface Asked {
  call: ToolCall
  reply: (verdict: CodexVerdict) => unknown
  /** The reply when Codex no longer needs an answer, as after an interrupt. */
  cancelled: unknown
}

type Started = (itemId: string) => ToolCall | undefined

// A native approval can only execute the original arguments. Never silently discard an edit.
const originalAllowed = (verdict: CodexVerdict) => verdict.allow && verdict.input === undefined

const accept = (verdict: CodexVerdict) => ({ decision: originalAllowed(verdict) ? 'accept' : 'decline' })

function command(params: unknown, started: Started): Asked {
  const request = commandRequest.parse(params)
  if (request.kind === 'writeStdin') {
    throw new Error('Seti does not let Codex write to a running command')
  }
  const fromRequest = request.commandActions?.[0]?.command ?? request.command ?? ''
  const call: ToolCall = started(request.itemId) ?? {
    callId: request.itemId,
    kind: 'shell',
    name: 'Bash',
    input: { command: fromRequest },
    shell: { action: 'run', command: fromRequest },
  }
  const why = request.reason ?? undefined
  const told =
    why === undefined || call.shell === undefined ? call : { ...call, shell: { ...call.shell, description: why } }
  return { call: told, reply: accept, cancelled: { decision: 'cancel' } }
}

function fileChange(params: unknown, started: Started): Asked {
  const { itemId } = fileRequest.parse(params)
  const call = started(itemId)
  if (call === undefined) {
    throw new Error(`Codex asked about an edit Seti never saw start (${itemId})`)
  }
  return { call, reply: accept, cancelled: { decision: 'cancel' } }
}

/** A server's own question goes to Seti like any ask; Seti answers it or puts it to the user. */
function serverAsked(params: unknown): Asked {
  const request = serverQuestion.parse(params)
  const url = request.mode === 'url' ? (request.url ?? undefined) : undefined
  const call = elicitationCall({
    server: request.serverName,
    message: request.message,
    mode: request.mode,
    ...(url === undefined ? {} : { url }),
    schema: request.mode === 'form' ? (request.requestedSchema ?? null) : null,
  })
  const reply = (verdict: CodexVerdict) =>
    verdict.allow
      ? { action: 'accept', content: verdict.input ?? {}, _meta: null }
      : { action: 'decline', content: null, _meta: null }
  return { call, reply, cancelled: { action: 'cancel', content: null, _meta: null } }
}

function mcp(params: unknown): Asked {
  if (!approvalKind.safeParse(params).success) {
    return serverAsked(params)
  }
  const request = mcpRequest.parse(params)
  if (request._meta.codex_approval_kind !== 'mcp_tool_call') {
    throw new Error(`Seti does not answer ${request._meta.codex_approval_kind} elicitations`)
  }
  const server = request.serverName
  const tool = request._meta.tool_name
  const call: ToolCall = {
    callId: `${server}:${tool}`,
    kind: 'mcp',
    name: `mcp__${server}__${tool}`,
    input: request._meta.tool_params,
    mcp: { server, tool },
  }
  const reply = (verdict: CodexVerdict) => ({
    action: originalAllowed(verdict) ? 'accept' : 'decline',
    content: null,
    _meta: null,
  })
  return { call, reply, cancelled: { action: 'cancel', content: null, _meta: null } }
}

/** The user's answers by question text, as a question verdict carries them. */
function answersOf(verdict: CodexVerdict): Map<string, string> {
  const given = verdict.allow ? verdict.input?.answers : undefined
  const entries = typeof given === 'object' && given !== null ? Object.entries(given) : []
  return new Map(entries.flatMap(([text, answer]) => (typeof answer === 'string' ? [[text, answer] as const] : [])))
}

function question(params: unknown, started: Started): Asked {
  const request = questionRequest.parse(params)
  const [asked] = projectCodex({ root: '', message: { method: 'item/tool/requestUserInput', params } })
  const call = started(request.itemId) ?? (asked?.type === 'tool.started' ? asked.call : undefined)
  if (call === undefined) {
    throw new Error('Codex asked a question Seti cannot read')
  }
  const reply = (verdict: CodexVerdict) => {
    const given = answersOf(verdict)
    const answers = request.questions.map((one) => [one.id, { answers: [given.get(one.question) ?? ''] }] as const)
    return { answers: Object.fromEntries(answers) }
  }
  return { call, reply, cancelled: { answers: {} } }
}

type Reader = (params: unknown, started: Started) => Asked

const READERS: Partial<Record<string, Reader>> = {
  'item/commandExecution/requestApproval': command,
  'item/fileChange/requestApproval': fileChange,
  'mcpServer/elicitation/request': mcp,
  'item/tool/requestUserInput': question,
}

/**
 * The call a request of Codex's asks about and how to reply; null for a request Seti does not
 * answer. Answers are only accept or decline, never "for the session": every call comes back.
 */
export function askedOf(method: string, params: unknown, started: Started): Asked | null {
  return READERS[method]?.(params, started) ?? null
}

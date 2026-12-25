import type { IncomingMessage, ServerResponse } from 'node:http'
import { isRecord, type NodeAnswer, type NodeAsk } from '@seti/shared'
import { answer, type Target } from './egress-answers.js'
import { identity, readUpTo, type BodyPlan } from './egress-body.js'
import { replyArgs } from './gmail/args.js'
import { GMAIL_HOST } from './messaging/profiles.js'
import { callHash } from './permission-grants.js'

/** Hands an allowed Gmail reply to the control plane; rejects when Seti cannot be asked. */
export type MailDeliver = (call: NodeAsk<'mail.deliver'>) => Promise<NodeAnswer<'mail.deliver'>>

/** The most of a request to Gmail's MCP host the proxy reads to find a reply in it. */
const MAIL_LIMIT = 40 * 1024 * 1024
const JSON_TYPE = 'application/json'

/** Why a batch holding a reply is refused: Seti delivers a reply only as a call of its own. */
const BATCHED = 'Seti sandbox proxy: send a Gmail reply as its own request, not in a batch.'

const UNASKED =
  'Seti could not finish this reply and cannot say whether Gmail sent it. Check Sent in Gmail ' +
  'before sending it again.'

interface Held {
  id: unknown
  ask: NodeAsk<'mail.deliver'>
}

/** The reply a JSON-RPC message calls, as `replyArgs` reads it; null for any other message. */
function heldCall(message: unknown): Held | null {
  if (!isRecord(message) || message.method !== 'tools/call' || !isRecord(message.params)) {
    return null
  }
  const { name, arguments: args } = message.params
  if ((name !== 'reply' && name !== 'send_message') || !isRecord(args) || replyArgs(name, args) === null) {
    return null
  }
  return { id: message.id ?? null, ask: { tool: name, hash: callHash(name, args) } }
}

const rpc = (id: unknown, body: Record<string, unknown>) => JSON.stringify({ jsonrpc: '2.0', id, ...body })

/** The whole body when it is small enough to look in; null when the client went away. */
async function wholeBody(req: IncomingMessage, plan: BodyPlan): Promise<BodyPlan | null> {
  if (plan.kind !== 'stream') {
    return plan
  }
  const read = await readUpTo(req, MAIL_LIMIT)
  if (read === null) {
    return null
  }
  return read.complete ? { kind: 'whole', body: read.head } : { kind: 'rest', head: read.head, watch: [] }
}

function parsed(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'))
  } catch {
    return null
  }
}

interface HeldRequest {
  target: Target
  req: IncomingMessage
  res: ServerResponse
  plan: BodyPlan
}

/**
 * Holds a Gmail reply on its way to Google's Gmail MCP server and asks the control plane to
 * deliver it (THR-25): an answer goes back to the agent as the server's own, and anything else
 * goes on to Google unchanged. Returns how the body goes on, or null once answered.
 */
export async function holdMail(
  { target, req, res, plan }: HeldRequest,
  deliver: MailDeliver | undefined,
): Promise<BodyPlan | null> {
  if (deliver === undefined || target.host !== GMAIL_HOST || req.method !== 'POST' || !identity(req.headers)) {
    return plan
  }
  const read = await wholeBody(req, plan)
  if (read?.kind !== 'whole') {
    return read
  }
  const message = parsed(read.body)
  if (Array.isArray(message)) {
    if (!message.some((one) => heldCall(one) !== null)) {
      return read
    }
    answer(res, 400, rpc(null, { error: { code: -32600, message: BATCHED } }), JSON_TYPE)
    return null
  }
  const held = heldCall(message)
  if (held === null) {
    return read
  }
  const delivered = await deliver(held.ask).catch(() => null)
  if (delivered?.kind === 'pass') {
    return read
  }
  const result = delivered?.result ?? { content: [{ type: 'text', text: UNASKED }], isError: true }
  answer(res, 200, rpc(held.id, { result }), JSON_TYPE)
  return null
}

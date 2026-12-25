import type { IncomingMessage, ServerResponse } from 'node:http'
import { isRecord, type NodeAnswer, type NodeAsk } from '@seti/shared'
import { answer, type Target } from './egress-answers.js'
import { bodyTypeOf, identity, readUpTo, type BodyPlan } from './egress-body.js'
import { replyArgs } from './gmail/args.js'
import { GMAIL_HOST } from './messaging/profiles.js'
import { callHash, nestedPast } from './permission-grants.js'

/** Hands an allowed Gmail reply to the control plane; rejects when Seti cannot be asked. */
export type MailDeliver = (call: NodeAsk<'mail.deliver'>) => Promise<NodeAnswer<'mail.deliver'>>

/** The most of one request to Gmail's MCP host the proxy reads to find a reply in it. */
const MAIL_LIMIT = 40 * 1024 * 1024
/** The most every proxy of this process holds at once; a body past it streams on unread. */
const TOTAL_LIMIT = 64 * 1024 * 1024
/** Arguments nested deeper than this are no reply Seti delivers, and are never hashed. */
const MAX_NESTING = 64
const JSON_TYPE = 'application/json'
const OPEN_BRACE = 0x7b

const UNASKED =
  'Seti could not finish this reply and cannot say whether Gmail sent it. Check Sent in Gmail ' +
  'before sending it again.'

/** The bytes the proxies of this process hold for replies, as reserved before each read. */
let reserved = 0
/** The proxies, by their delivery, that hold a body now; each holds one at a time. */
const holding = new WeakSet<MailDeliver>()

interface Held {
  id: unknown
  ask: NodeAsk<'mail.deliver'>
}

function heldCallOf(message: unknown): Held | null {
  if (!isRecord(message) || message.method !== 'tools/call' || !isRecord(message.params)) {
    return null
  }
  const { name, arguments: args } = message.params
  if ((name !== 'reply' && name !== 'send_message') || !isRecord(args) || nestedPast(args, MAX_NESTING)) {
    return null
  }
  return replyArgs(name, args) === null
    ? null
    : { id: message.id ?? null, ask: { tool: name, hash: callHash(name, args) } }
}

/** The reply a JSON-RPC message calls; null for any other message, and for any that fails to read. */
function heldCall(message: unknown): Held | null {
  try {
    return heldCallOf(message)
  } catch {
    return null
  }
}

/** A cheap look at the bytes: one JSON object that names a tool call of a reply tool. */
function mayHoldReply(body: Buffer): boolean {
  const start = body.findIndex((byte) => byte !== 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d)
  return (
    body[start] === OPEN_BRACE &&
    body.includes('"tools/call"') &&
    (body.includes('"reply"') || body.includes('"send_message"'))
  )
}

function parsed(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'))
  } catch {
    return null
  }
}

/** Whether a request may carry a reply the proxy reads: a plain JSON POST to Gmail's MCP host. */
const wanted = (target: Target, req: IncomingMessage) =>
  target.host === GMAIL_HOST &&
  req.method === 'POST' &&
  identity(req.headers) &&
  bodyTypeOf(req.headers['content-type']) === 'json'

interface HeldRequest {
  target: Target
  req: IncomingMessage
  res: ServerResponse
  plan: BodyPlan
}

/** Asks for the reply a whole body calls and answers it; the body goes on when it calls none. */
async function deliverHeld(body: Buffer, res: ServerResponse, deliver: MailDeliver): Promise<BodyPlan | null> {
  const whole: BodyPlan = { kind: 'whole', body }
  const held = mayHoldReply(body) ? heldCall(parsed(body)) : null
  if (held === null) {
    return whole
  }
  const delivered = await deliver(held.ask).catch(() => null)
  if (delivered?.kind === 'pass') {
    return whole
  }
  const result = delivered?.result ?? { content: [{ type: 'text', text: UNASKED }], isError: true }
  answer(res, 200, JSON.stringify({ jsonrpc: '2.0', id: held.id, result }), JSON_TYPE)
  return null
}

/** Reads the body within this proxy's turn and the process's cap, then looks for a reply in it. */
async function readAndDeliver(req: IncomingMessage, res: ServerResponse, deliver: MailDeliver, limit: number) {
  holding.add(deliver)
  reserved += limit
  try {
    const read = await readUpTo(req, limit)
    if (read === null) {
      return null
    }
    return read.complete
      ? await deliverHeld(read.head, res, deliver)
      : ({ kind: 'rest', head: read.head, watch: [] } as const)
  } finally {
    holding.delete(deliver)
    reserved -= limit
  }
}

/**
 * Holds a Gmail reply on its way to Google's Gmail MCP server and asks the control plane to
 * deliver it (THR-25): an answer goes back to the agent as the server's own, and anything else
 * goes on to Google unchanged. A proxy holds one body at a time and the process at most
 * TOTAL_LIMIT; a body past either streams on unread. Returns how the body goes on, or null once
 * answered.
 */
export async function holdMail(
  { target, req, res, plan }: HeldRequest,
  deliver: MailDeliver | undefined,
): Promise<BodyPlan | null> {
  if (deliver === undefined || plan.kind === 'rest' || !wanted(target, req)) {
    return plan
  }
  if (plan.kind === 'whole') {
    return deliverHeld(plan.body, res, deliver)
  }
  const limit = Math.min(MAIL_LIMIT, TOTAL_LIMIT - reserved)
  const declared = Number(req.headers['content-length'] ?? '0')
  if (holding.has(deliver) || limit <= 0 || Number.isNaN(declared) || declared > limit) {
    return plan
  }
  return readAndDeliver(req, res, deliver, limit)
}

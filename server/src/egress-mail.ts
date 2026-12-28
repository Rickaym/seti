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
/** The most every proxy of this process holds at once; a body past it is refused. */
const TOTAL_LIMIT = 64 * 1024 * 1024
/** Arguments nested deeper than this are no reply Seti delivers, and are never hashed. */
const MAX_NESTING = 64
/** More objects and arrays than a reply's arguments have; a body past it is never parsed. */
const MAX_CONTAINERS = 10_000
/** How long a held body may take to arrive before the proxy gives up on it. */
const READ_MS = 30_000
const JSON_TYPE = 'application/json'
const OPEN_BRACE = 0x7b
const OPEN_BRACKET = 0x5b

const LATE =
  'Seti sandbox proxy: the request body did not arrive within 30 seconds, so nothing was sent. ' + 'Send it again.'

const UNASKED =
  'Seti could not finish this reply and cannot say whether Gmail sent it. Check Sent in Gmail ' +
  'before sending it again.'

/** The bytes the proxies of this process hold for replies, as reserved before each read. */
let reserved = 0
/** The proxies, by their delivery, that hold a body now; each holds one at a time. */
const holding = new WeakSet<MailDeliver>()

interface Held {
  id: string | number | null
  ask: NodeAsk<'mail.deliver'>
}

/** A JSON-RPC id the answer can carry: a string, a number or none. */
const plainId = (id: unknown): id is string | number | null | undefined =>
  id === undefined || id === null || typeof id === 'string' || typeof id === 'number'

const BLOCK = { blocked: true } as const
type Decision = Held | typeof BLOCK | null

/** Only a fresh message or an unrelated tool may go to the connector. */
function heldCall(message: unknown): Decision {
  if (!isRecord(message)) {
    return BLOCK
  }
  if (message.method !== 'tools/call') {
    return null
  }
  if (!isRecord(message.params)) {
    return BLOCK
  }
  const { name, arguments: args } = message.params
  if (name !== 'reply' && name !== 'send_message') {
    return null
  }
  if (!isRecord(args) || !plainId(message.id) || nestedPast(args, MAX_NESTING)) {
    return BLOCK
  }
  if (name === 'send_message' && !('replyToMessageId' in args || 'replyThreadId' in args || 'draftId' in args)) {
    return null
  }
  if (replyArgs(name, args) === null) {
    return BLOCK
  }
  return { id: message.id ?? null, ask: { tool: name, hash: callHash(name, args) } }
}

/** Whether the bytes open at most MAX_CONTAINERS objects and arrays, by every `{` and `[`. */
function fewContainers(body: Buffer): boolean {
  let count = 0
  for (const byte of body) {
    if ((byte === OPEN_BRACE || byte === OPEN_BRACKET) && ++count > MAX_CONTAINERS) {
      return false
    }
  }
  return true
}

function heldIn(body: Buffer): Decision {
  if (body.length > MAIL_LIMIT || !fewContainers(body)) {
    return BLOCK
  }
  try {
    return heldCall(JSON.parse(body.toString('utf8')))
  } catch {
    return BLOCK
  }
}

function refuse(res: ServerResponse) {
  answer(
    res,
    400,
    JSON.stringify({
      error:
        'Seti could not verify this Gmail request. Nothing was sent. For replies, open the original and use reply with its messageId. Send new mail with explicit content instead of a draft ID.',
    }),
    JSON_TYPE,
  )
  return null
}

interface HeldRequest {
  target: Target
  req: IncomingMessage
  res: ServerResponse
  plan: BodyPlan
}

async function deliverHeld(body: Buffer, held: Decision, res: ServerResponse, deliver: MailDeliver | undefined) {
  if (held === null) {
    return { kind: 'whole', body } as const
  }
  if ('blocked' in held || deliver === undefined) {
    return refuse(res)
  }
  const delivered = await deliver(held.ask).catch(() => null)
  const result =
    delivered?.kind === 'answer' ? delivered.result : { content: [{ type: 'text', text: UNASKED }], isError: true }
  answer(res, 200, JSON.stringify({ jsonrpc: '2.0', id: held.id, result }), JSON_TYPE)
  return null
}

type Read = Buffer | 'large' | 'late' | null

/**
 * Reads the body within this proxy's one slot and the process's cap, both released
 * before any delivery waits; a body that is late after READ_MS, too large or gone comes back so.
 */
async function readHeld(req: IncomingMessage, deliver: MailDeliver, limit: number): Promise<Read> {
  holding.add(deliver)
  reserved += limit
  const deadline = new AbortController()
  const timer = setTimeout(() => {
    deadline.abort()
  }, READ_MS)
  try {
    const read = await readUpTo(req, limit, deadline.signal)
    if (read === null) {
      return deadline.signal.aborted ? 'late' : null
    }
    return read.complete ? read.head : 'large'
  } finally {
    clearTimeout(timer)
    holding.delete(deliver)
    reserved -= limit
  }
}

const noDelivery: MailDeliver = async () => Promise.reject(new Error('No mail delivery'))

function acceptsBody(req: IncomingMessage) {
  return identity(req.headers) && bodyTypeOf(req.headers['content-type']) === 'json'
}

/** Gmail requests that cannot be classified must never stream through as unchecked sends. */
export async function holdMail(
  { target, req, res, plan }: HeldRequest,
  deliver: MailDeliver | undefined,
): Promise<BodyPlan | null> {
  if (target.host !== GMAIL_HOST || req.method !== 'POST') {
    return plan
  }
  if (plan.kind === 'rest' || !acceptsBody(req)) {
    req.resume()
    return refuse(res)
  }
  if (plan.kind === 'whole') {
    return deliverHeld(plan.body, heldIn(plan.body), res, deliver)
  }
  const limit = Math.min(MAIL_LIMIT, TOTAL_LIMIT - reserved)
  const declared = Number(req.headers['content-length'] ?? '0')
  const slot = deliver ?? noDelivery
  if (holding.has(slot) || limit <= 0 || Number.isNaN(declared) || declared > limit) {
    req.resume()
    return refuse(res)
  }
  const read = await readHeld(req, slot, limit)
  if (read === 'late') {
    answer(res, 408, LATE)
    req.resume()
    return null
  }
  if (read === 'large') {
    req.resume()
    return refuse(res)
  }
  return read === null ? null : deliverHeld(read, heldIn(read), res, deliver)
}

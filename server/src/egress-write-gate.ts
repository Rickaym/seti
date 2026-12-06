import type { IncomingMessage, ServerResponse } from 'node:http'
import type { EgressWrite, EgressWriteAnswer } from '@seti/shared'
import type { Target } from './egress-answers.js'
import { BODY_LIMIT, identity, readUpTo, type BodyPlan } from './egress-body.js'
import { isGitHub } from './egress-hosts.js'
import { classifyGitHub, settleWithBody, type BodyNeed } from './egress-writes.js'

/** Decides a credentialed write the proxy read; rejects when Seti cannot say. */
export type WriteCheck = (write: EgressWrite) => Promise<EgressWriteAnswer>

/** How much of a receive-pack request the proxy reads for its refs before the pack streams on. */
const PACK_HEAD = 64 * 1024

const UNCHECKED: EgressWriteAnswer = {
  allow: false,
  status: 503,
  reason: 'Seti could not check this write',
  body: 'Seti sandbox proxy: Seti could not check this write to GitHub, so it sent nothing. Retry in a moment.',
}

/** The body as the proxy will send it, and what it read of it for the check, if anything. */
interface Read {
  plan: BodyPlan
  body: Buffer | null
}

/** Reads what the check needs of the body; null when the client went away while it read. */
async function readFor(need: BodyNeed, req: IncomingMessage, plan: BodyPlan): Promise<Read | null> {
  if (plan.kind === 'whole') {
    return { plan, body: plan.body }
  }
  if (plan.kind === 'rest') {
    return { plan, body: need === 'pack' ? plan.head : null }
  }
  if (need !== 'pack' && !identity(req.headers)) {
    return { plan, body: null }
  }
  const read = await readUpTo(req, need === 'pack' ? PACK_HEAD : BODY_LIMIT)
  if (read === null) {
    return null
  }
  if (read.complete) {
    return { plan: { kind: 'whole', body: read.head }, body: read.head }
  }
  return { plan: { kind: 'rest', head: read.head, watch: [] }, body: need === 'pack' ? read.head : null }
}

function refuse(res: ServerResponse, refusal: Extract<EgressWriteAnswer, { allow: false }>): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  const type = 'text/plain; charset=utf-8'
  res.writeHead(refusal.status, refusal.reason, {
    'content-type': type,
    'content-length': Buffer.byteLength(refusal.body),
  })
  res.end(refusal.body)
}

/**
 * Holds a request to GitHub until Seti decides it when it writes: a read passes untouched, a
 * write goes on only on Seti's allow. Returns how the body goes on, or null once answered.
 */
export async function gateWrite(
  { target, req, res, plan }: { target: Target; req: IncomingMessage; res: ServerResponse; plan: BodyPlan },
  check: WriteCheck | undefined,
): Promise<BodyPlan | null> {
  if (check === undefined || !isGitHub(target.host)) {
    return plan
  }
  const classified = classifyGitHub(target.host, req.method ?? 'GET', req.url ?? '/')
  if (classified.read) {
    return plan
  }
  const read = classified.need === null ? { plan, body: null } : await readFor(classified.need, req, plan)
  if (read === null) {
    return null
  }
  const write =
    classified.need === null ? classified.write : settleWithBody(classified.write, classified.need, read.body)
  if (write === null) {
    return read.plan
  }
  const answer = await check(write).catch(() => UNCHECKED)
  if (answer.allow) {
    return read.plan
  }
  refuse(res, answer)
  req.resume()
  return null
}

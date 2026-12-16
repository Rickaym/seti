import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage, OutgoingHttpHeader, ServerResponse } from 'node:http'
import type https from 'node:https'
import type { EgressWrite, EgressWriteAnswer } from '@seti/shared'
import { OVERRIDDEN_METHOD, UNBOUND_MERGE, type Target } from './egress-answers.js'
import { BODY_LIMIT, identity, readUpTo, type BodyPlan } from './egress-body.js'
import { forgetPlain, withBranchFacts } from './egress-branch-facts.js'
import { githubLookup, type GitHubLookup, type Route } from './egress-github-get.js'
import { bindGraphqlMerge } from './egress-graphql.js'
import { isGitHub } from './egress-hosts.js'
import { formOverrides, overridesMethod, sendsForm } from './egress-path.js'
import { bindRestMerge, classifyGitHub, settleWithBody, type BodyNeed, type Classified } from './egress-writes.js'

/** Decides a credentialed write the proxy read; rejects when Seti cannot say. */
export type WriteCheck = (write: EgressWrite) => Promise<EgressWriteAnswer>

/** How much of a receive-pack request the proxy reads for its refs before the pack streams on. */
const PACK_HEAD = 64 * 1024

/** How often the proxy tells a client it still works on a held write, so it keeps waiting. */
const KEEP_ALIVE_MS = 20_000

/** Asks Seti about the write while the client waits, telling it at intervals that work goes on. */
async function waitFor(check: WriteCheck, write: EgressWrite, res: ServerResponse, every: number) {
  const beat = setInterval(() => {
    if (!res.headersSent && !res.destroyed) {
      res.writeProcessing()
    }
  }, every)
  try {
    return await check(write)
  } catch {
    return UNCHECKED
  } finally {
    clearInterval(beat)
  }
}

const OVERRIDDEN: Extract<EgressWriteAnswer, { allow: false }> = {
  allow: false,
  status: 403,
  reason: 'Seti refuses another method than the request names',
  body: OVERRIDDEN_METHOD,
}

const UNBOUND: Extract<EgressWriteAnswer, { allow: false }> = {
  allow: false,
  status: 409,
  reason: 'Seti could not tie the merge to the approved commit',
  body: UNBOUND_MERGE,
}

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

/** The check for a request that carries a credential, and lookups with that credential. */
export function writeGate(
  authorization: OutgoingHttpHeader | undefined,
  check: WriteCheck | undefined,
  route: Route,
  agent: https.Agent,
): { check: WriteCheck | undefined; lookup: GitHubLookup | undefined } {
  if (authorization === undefined) {
    return { check: undefined, lookup: undefined }
  }
  return { check, lookup: typeof authorization === 'string' ? githubLookup(route, agent, authorization) : undefined }
}

const sha256 = (body: Buffer) => createHash('sha256').update(body).digest('hex')

/** A request to the proxy's gate, and how to ask GitHub with the credential it carries. */
interface Gated {
  target: Target
  req: IncomingMessage
  res: ServerResponse
  plan: BodyPlan
  lookup?: GitHubLookup | undefined
}

/**
 * Holds a request to GitHub until Seti decides it when it writes: a read passes untouched, a
 * write goes on only on Seti's allow, and one that could be read as another method is refused.
 * Returns how the body goes on, or null once answered.
 */
export async function gateWrite(
  { target, req, res, plan, lookup }: Gated,
  check: WriteCheck | undefined,
  keepAliveMs = KEEP_ALIVE_MS,
): Promise<BodyPlan | null> {
  if (check === undefined || !isGitHub(target.host)) {
    return plan
  }
  const at = req.url ?? '/'
  if (overridesMethod(at, req.headers)) {
    return refused(req, res, OVERRIDDEN)
  }
  const classified = classifyGitHub(target.host, req.method ?? 'GET', at)
  if (classified.read) {
    return plan
  }
  const read = await settle(classified, req, plan, sendsForm(target.host.toLowerCase(), req.headers))
  if (read === null || read === 'overridden') {
    return read === null ? null : refused(req, res, OVERRIDDEN)
  }
  const settled = read.write
  if (settled === null) {
    return read.plan
  }
  const write = await stamped(settled, read.body, lookup)
  const answer = await waitFor(check, write, res, keepAliveMs)
  noteAllowed(answer, write, lookup)
  return answer.allow
    ? (allowed(answer.head, classified.need, read) ?? refused(req, res, UNBOUND))
    : refused(req, res, answer)
}

/** After a merge or destructive change goes on, reads the credential's branches afresh. */
function noteAllowed(answer: EgressWriteAnswer, write: EgressWrite, lookup: GitHubLookup | undefined): void {
  if (answer.allow && lookup !== undefined && (write.merge !== null || write.danger !== null)) {
    forgetPlain(lookup.key)
  }
}

/** The write as Seti reads it: what GitHub tells its credential, and its body's digest. */
async function stamped(write: EgressWrite, body: Buffer | null, lookup: GitHubLookup | undefined) {
  const digest = body === null ? randomUUID() : sha256(body)
  return { ...(await withBranchFacts(write, lookup)), digest }
}

/** How an allowed write's body goes on, held to the approved head; null when it cannot be. */
function allowed(head: string | undefined, need: BodyNeed | null, read: Read): BodyPlan | null {
  if (head === undefined) {
    return read.plan
  }
  const held = bound(need, read.body, head)
  return held === null ? null : { kind: 'whole', body: held }
}

/** The merge's body held to the approved head: `sha` for REST, `expectedHeadOid` for GraphQL. */
function bound(need: BodyNeed | null, body: Buffer | null, head: string): Buffer | null {
  if (need === 'merge') {
    return bindRestMerge(body, head)
  }
  return need === 'graphql' && body !== null ? bindGraphqlMerge(body, head) : null
}

/** What the gate read of a write: how its body goes on, and the write as its body settles it. */
interface Settled extends Read {
  write: EgressWrite | null
}

/** Reads what the write needs of its body, and a form's fields; null when the client went away. */
async function settle(
  classified: Extract<Classified, { read: false }>,
  req: IncomingMessage,
  plan: BodyPlan,
  form: boolean,
): Promise<Settled | 'overridden' | null> {
  const need = classified.need ?? (form ? 'merge' : null)
  const read = need === null ? { plan, body: null } : await readFor(need, req, plan)
  if (read === null) {
    return null
  }
  if (form && formOverrides(read.body)) {
    return 'overridden'
  }
  const { write, need: settles } = classified
  return { ...read, write: settles === null ? write : settleWithBody(write, settles, read.body) }
}

/** Answers the client with the refusal and drops what is left of its body. */
function refused(req: IncomingMessage, res: ServerResponse, refusal: Extract<EgressWriteAnswer, { allow: false }>) {
  refuse(res, refusal)
  req.resume()
  return null
}

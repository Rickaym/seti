import { isDeepStrictEqual } from 'node:util'
import { EA_ASK_HEADER, EA_AUTHOR, isSecurityAccess, type AccessKind } from '@seti/shared'
import type { Context, MiddlewareHandler } from 'hono'
import { currentRequestSource } from './access.js'
import { fail, HttpError } from './http.js'

/** True for a request the EA voice bot made with its own token. */
export const fromEa = (): boolean => currentRequestSource()?.via === 'ea'

/** True inside a seti tool an agent called. */
export const fromAgent = (): boolean => currentRequestSource()?.via === 'agent'

/** True inside a call a mod's server code makes through the mod API. */
const fromMod = (): boolean => currentRequestSource()?.via === 'mod'

/** True for anyone acting for the user rather than the user: the EA, an agent or a mod. */
export const fromDelegate = (): boolean => fromEa() || fromAgent() || fromMod()

/** True only for the user, in Seti's page or with its own token; false for every other caller. */
export function fromUserAtSeti(): boolean {
  const via = currentRequestSource()?.via
  return via === 'local' || via === 'session' || via === 'public'
}

/**
 * What no mod may do at any tier: run programs, see or change security settings, credentials,
 * connections or secrets, share, write as the user, or install, enable or grant mods.
 */
export function refuseMod(what: string): void {
  if (fromMod()) {
    throw new HttpError(403, `Mods cannot ${what}; only the user does that, in Seti`)
  }
}

/** Below Seti control Full, the agents a seti tool call may act on; null for anyone else. */
export function reachOnly(): readonly string[] | null {
  const source = currentRequestSource()
  return source?.via === 'agent' && source.scope !== 'full' ? source.reach : null
}

export const OUTSIDE_REACH =
  'At Seti control Self your seti tools act only on you and the workers you started; the user can give you ' +
  'Full in your access'

/** The refusal of a reach past the calling agent and the workers it started. */
export const outsideSelf = (): HttpError => new HttpError(403, OUTSIDE_REACH)

/** Below Seti control Full an agent's seti tools reach no agent but itself and checked workers. */
export function refuseOtherAgent(taskId: string): void {
  const reach = reachOnly()
  if (reach !== null && !reach.includes(taskId)) {
    throw outsideSelf()
  }
}

/** The refusal of a seti tool that would act on the agent calling it, such as stopping it. */
export const onSelf = (what: string) => `You cannot ${what} yourself with a seti tool; the user does that in Seti.`

/** An agent's seti tools never stop, archive, delete, rewind, restart or retry the agent itself. */
export function refuseOnSelf(taskId: string, what: string): void {
  const source = currentRequestSource()
  if (source?.via === 'agent' && source.taskId === taskId) {
    throw new HttpError(403, onSelf(what))
  }
}

/** Below Seti control Full an agent changes nothing every agent shares. */
export function refuseAtSelf(what: string): void {
  if (reachOnly() !== null) {
    throw new HttpError(403, `Below Seti control Full you cannot ${what}; the user can give you Full in your access`)
  }
}

/** Security settings stay the user's: agents' seti tools and mods never change them. */
export function refuseAgent(what: string): void {
  refuseMod(what)
  if (fromAgent()) {
    throw new HttpError(403, `Agents cannot ${what}; only the user does that, in Seti`)
  }
}

/** Who writes a message Seti sends for the EA, an agent or a mod, such as a new agent's first one. */
export function promptAuthor(): string | undefined {
  const source = currentRequestSource()
  if (source?.via === 'ea') {
    return EA_AUTHOR
  }
  if (source?.via === 'mod') {
    return `the ${source.modId} mod`
  }
  return source?.via === 'agent' ? `agent "${source.title}"` : undefined
}

/** The refusal of a prompt the EA or an agent would write into an agent's conversation. */
export const PROMPT_AS_USER = 'The EA and agents message agents through the group chat'

/**
 * Only the user writes an agent's prompts: the EA and agents' seti tools reach it through the
 * group chat, which marks who wrote each message, and never as the user.
 */
export function refusePromptAsUser(): void {
  refuseMod("write into an agent's conversation")
  if (fromEa() || fromAgent()) {
    throw new HttpError(403, PROMPT_AS_USER)
  }
}

/** The 403 an EA request gets for what stays the user's: secrets, security settings, commands. */
export const refuseEa = (c: Context, what: string) =>
  fail(c, 403, 'Forbidden', `The EA cannot ${what}; the user does that in Seti`)

/** Refuses every EA request to the routes it guards, whatever the EA's own tools offer. */
export const notEa =
  (what: string): MiddlewareHandler =>
  async (c, next) => {
    refuseMod(what)
    if (fromEa()) {
      return refuseEa(c, what)
    }
    await next()
    return undefined
  }

/** Like notEa, and refuses agents' seti tools too: routes only the user ever calls. */
export const userOnly =
  (what: string): MiddlewareHandler =>
  async (c, next) => {
    refuseAgent(what)
    if (fromEa()) {
      return refuseEa(c, what)
    }
    await next()
    return undefined
  }

/**
 * Passes only the user, in Seti's page or with its own token: the EA gets its refusal for `what`,
 * and agents, mods, paired devices and anyone else get `refusal`. Unlike userOnly it lists who
 * may pass, so a new kind of caller is refused until it is added.
 */
export const userAtSeti =
  (what: string, refusal: string): MiddlewareHandler =>
  async (c, next) => {
    if (fromEa()) {
      return refuseEa(c, what)
    }
    if (!fromUserAtSeti()) {
      return fail(c, 403, 'Forbidden', refusal)
    }
    await next()
    return undefined
  }

/** Like notEa, for writes only: the EA may still read what the guarded routes show. */
export const eaReadOnly =
  (what: string): MiddlewareHandler =>
  async (c, next) => {
    if (c.req.method !== 'GET') {
      refuseMod(what)
    }
    if (c.req.method !== 'GET' && fromEa()) {
      return refuseEa(c, what)
    }
    await next()
    return undefined
  }

/**
 * The 403 an EA request gets for choosing ssh hosts or AWS, for one agent or by default: those
 * are security settings the EA may view but never change. Null when the request may go on.
 */
export const eaSecurityAccessRefusal = (c: Context, kinds: readonly AccessKind[]) =>
  fromEa() && kinds.some(isSecurityAccess) ? refuseEa(c, 'choose ssh hosts, network hosts or AWS for agents') : null

const SSH_WHAT = 'change ssh hosts, keys, passwords or trusted host keys'

/** SSH hosts, keys, passwords and host keys are the user's: the EA only views, agents never. */
export const eaSshReadOnly: MiddlewareHandler = async (c, next) => {
  if (c.req.method !== 'GET') {
    refuseAgent(SSH_WHAT)
  }
  return eaReadOnly(SSH_WHAT)(c, next)
}

/** The question id an EA request names (EA_ASK_HEADER) for an action on the user's word, or null. */
export function askNamed(c: Context): number | null {
  const id = Number(c.req.header(EA_ASK_HEADER) ?? '')
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * The one refusal the EA may pass, for the actions in EA_ON_WORD_TOOLS: Seti found the question
 * the request names, its spoken or typed yes came in the user turn right after it was asked and
 * was unused (`args` null otherwise), and its arguments equal `expected`, which the route
 * recomputes from what the request targets now. Throws the refusal otherwise.
 */
export function refuseUnlessOnWord(
  args: Readonly<Record<string, unknown>> | null,
  expected: Readonly<Record<string, unknown>>,
): void {
  if (args === null) {
    throw new HttpError(
      403,
      "The EA does this only on the user's own yes, spoken or typed in the turn right after it read " +
        'the change back; ask the user again',
    )
  }
  const changed = Object.keys(expected).filter((key) => !isDeepStrictEqual(args[key], expected[key]))
  if (changed.length > 0) {
    throw new HttpError(
      403,
      `What the user said yes to is not this request as it stands (${changed.join(', ')}); read it back again`,
    )
  }
}

/** What only the user does, refused for the EA, agents and mods in the function that does it. */
export function refuseDelegates(what: string): void {
  refuseAgent(what)
  if (fromEa()) {
    throw new HttpError(403, `The EA cannot ${what}; the user does that in Seti`)
  }
}

/** Agents change no agent's access; SSH and network hosts and AWS stay the user's, EA refused too. */
export function refuseAccessChange(kind: AccessKind, what: string): void {
  refuseAgent(what)
  if (isSecurityAccess(kind)) {
    refuseDelegates('choose ssh hosts, network hosts or AWS for agents')
  }
}

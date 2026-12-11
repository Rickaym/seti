import type { LimitKind, MessageBody } from '@seti/shared'
import { z } from 'zod'

/** Claude Code's plan windows; `overage` is a spend cap, which a reset does not lift. */
const PLAN_WINDOWS: ReadonlySet<string> = new Set([
  'five_hour',
  'seven_day',
  'seven_day_opus',
  'seven_day_sonnet',
  'seven_day_overage_included',
])

/** What the running turn said about a usage limit, which its end turns into a wait. */
export interface LimitHit {
  kind: LimitKind
  /** When the window that refused the turn resets; null when the runtime did not say. */
  resetsAt: string | null
}

interface TurnSignals {
  /** The runtime ended a request on a limit: Claude Code's rate_limit error, Codex's error. */
  stopped: boolean
  /** A plan window refused the turn, as opposed to a short burst limit. */
  plan: boolean
  /** A spend cap or a credit balance refused it, which no reset lifts. */
  spend: boolean
  resetsAt: string | null
}

const epoch = z.number().transform((seconds) => new Date(seconds * 1000).toISOString())

const claudeRejection = z.looseObject({
  type: z.literal('rate_limit_event'),
  rate_limit_info: z.looseObject({
    status: z.literal('rejected'),
    rateLimitType: z.string().optional(),
    resetsAt: epoch.optional(),
    errorCode: z.string().optional(),
  }),
})

const claudeError = z.looseObject({ type: z.literal('assistant'), error: z.literal('rate_limit') })

const codexError = z.looseObject({
  method: z.literal('error'),
  params: z.looseObject({
    error: z.looseObject({ codexErrorInfo: z.unknown().optional() }),
    willRetry: z.boolean(),
  }),
})

const codexWindow = z.looseObject({ usedPercent: z.number(), resetsAt: epoch.nullish() }).nullish()

const codexLimits = z.looseObject({
  method: z.literal('account/rateLimits/updated'),
  params: z.looseObject({ rateLimits: z.looseObject({ primary: codexWindow, secondary: codexWindow }) }),
})

const turns = new Map<string, TurnSignals>()

const signalsOf = (taskId: string): TurnSignals =>
  turns.get(taskId) ?? { stopped: false, plan: false, spend: false, resetsAt: null }

function claudeSignals(payload: unknown, now: TurnSignals): TurnSignals {
  if (claudeError.safeParse(payload).success) {
    return { ...now, stopped: true }
  }
  const rejected = claudeRejection.safeParse(payload)
  if (!rejected.success) {
    return now
  }
  const info = rejected.data.rate_limit_info
  if (info.rateLimitType === 'overage' || info.errorCode !== undefined) {
    return { ...now, spend: true }
  }
  const plan = info.rateLimitType === undefined ? info.resetsAt !== undefined : PLAN_WINDOWS.has(info.rateLimitType)
  return plan ? { ...now, plan: true, resetsAt: info.resetsAt ?? now.resetsAt } : now
}

/** The latest reset of a Codex window that is full, the one that holds the turn back. */
function codexReset(params: z.infer<typeof codexLimits>['params']): string | null {
  const { primary, secondary } = params.rateLimits
  const full = [primary, secondary].filter((window) => window !== null && window !== undefined)
  const resets = full.filter((window) => window.usedPercent >= 100).flatMap((window) => window.resetsAt ?? [])
  return resets.toSorted((a, b) => a.localeCompare(b)).at(-1) ?? null
}

function codexSignals(raw: unknown, now: TurnSignals): TurnSignals {
  const message = z.looseObject({ message: z.unknown() }).safeParse(raw)
  const payload = message.success ? message.data.message : undefined
  const limits = codexLimits.safeParse(payload)
  if (limits.success) {
    const reset = codexReset(limits.data.params)
    return reset === null ? now : { ...now, resetsAt: reset }
  }
  const error = codexError.safeParse(payload)
  if (!error.success || error.data.params.willRetry) {
    return now
  }
  const info = JSON.stringify(error.data.params.error.codexErrorInfo ?? '')
  if (info.includes('usageLimitExceeded')) {
    return { ...now, stopped: true, plan: true }
  }
  return /rateLimitExceeded|"httpStatusCode":429/.test(info) ? { ...now, stopped: true } : now
}

/** Notes what a stored message of the running turn says about a usage limit. */
export function noteLimitSignals(taskId: string, body: MessageBody): void {
  if (body.kind !== 'sdk' || body.runtime === 'gemini') {
    return
  }
  const now = signalsOf(taskId)
  const next = body.runtime === 'codex' ? codexSignals(body.payload, now) : claudeSignals(body.payload, now)
  if (next !== now) {
    turns.set(taskId, next)
  }
}

/** The limit that ended the turn, if one did, and forgets the turn's signals. */
export function takeLimitHit(taskId: string): LimitHit | null {
  const signals = turns.get(taskId)
  turns.delete(taskId)
  if (signals?.stopped !== true || signals.spend) {
    return null
  }
  return signals.plan ? { kind: 'plan', resetsAt: signals.resetsAt } : { kind: 'burst', resetsAt: null }
}

/** Forgets the signals of an earlier turn when a new one starts. */
export function forgetLimitSignals(taskId: string): void {
  turns.delete(taskId)
}

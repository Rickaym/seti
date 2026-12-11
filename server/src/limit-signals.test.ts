import type { MessageBody } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { forgetLimitSignals, noteLimitSignals, takeLimitHit } from './limit-signals.js'

const claude = (payload: Record<string, unknown>) => ({ kind: 'sdk', payload }) as unknown as MessageBody
const codex = (method: string, params: unknown) =>
  ({ kind: 'sdk', runtime: 'codex', payload: { root: 't', message: { method, params } } }) as unknown as MessageBody

const limitError = claude({ type: 'assistant', error: 'rate_limit', message: { content: [] } })
const rejected = (rateLimitType: string, resetsAt?: number) =>
  claude({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType, resetsAt } })

function hitAfter(...bodies: MessageBody[]) {
  forgetLimitSignals('t')
  for (const body of bodies) {
    noteLimitSignals('t', body)
  }
  return takeLimitHit('t')
}

describe('limit signals', () => {
  it('reads a Claude Code plan rejection with the reset of the window that refused the turn', () => {
    expect(hitAfter(rejected('seven_day', 1_800_000_000), limitError)).toEqual({
      kind: 'plan',
      resetsAt: new Date(1_800_000_000 * 1000).toISOString(),
    })
  })

  it('needs the turn to end on the limit, and leaves spend caps and other errors alone', () => {
    expect(hitAfter(rejected('five_hour', 1_800_000_000))).toBeNull()
    expect(hitAfter(rejected('overage', 1_800_000_000), limitError)).toBeNull()
    expect(hitAfter(limitError)).toEqual({ kind: 'burst', resetsAt: null })
    expect(hitAfter(claude({ type: 'assistant', error: 'overloaded', message: { content: [] } }))).toBeNull()
    expect(hitAfter(claude({ type: 'assistant', error: 'billing_error', message: { content: [] } }))).toBeNull()
    expect(hitAfter(claude({ type: 'assistant', error: 'authentication_failed', message: { content: [] } }))).toBeNull()
  })

  it('reads a Codex usage limit with the reset of its full window, and a 429 as a burst', () => {
    const limits = codex('account/rateLimits/updated', {
      rateLimits: {
        primary: { usedPercent: 40, resetsAt: 1_800_000_100 },
        secondary: { usedPercent: 100, resetsAt: 1_800_000_000 },
      },
    })
    const used = codex('error', { error: { message: 'limit', codexErrorInfo: 'usageLimitExceeded' }, willRetry: false })
    expect(hitAfter(limits, used)).toEqual({ kind: 'plan', resetsAt: new Date(1_800_000_000 * 1000).toISOString() })
    const burst = { httpConnectionFailed: { httpStatusCode: 429 } }
    expect(hitAfter(codex('error', { error: { message: '429', codexErrorInfo: burst }, willRetry: false }))).toEqual({
      kind: 'burst',
      resetsAt: null,
    })
    expect(hitAfter(codex('error', { error: { message: '429', codexErrorInfo: burst }, willRetry: true }))).toBeNull()
  })

  it('reads nothing from a Gemini turn', () => {
    const body = { kind: 'sdk', runtime: 'gemini', payload: { seti: 'ended', error: '429 quota' } }
    expect(hitAfter(body as unknown as MessageBody)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { RebuildBudget, refusedStatus } from './transport'

describe('RebuildBudget', () => {
  it('allows three rebuilds in a row, then none until refilled', () => {
    const budget = new RebuildBudget()
    expect([budget.take(), budget.take(), budget.take(), budget.take()]).toEqual([true, true, true, false])
    expect(budget.spentOut()).toBe(true)
    budget.refill()
    expect(budget.spentOut()).toBe(false)
    expect(budget.take()).toBe(true)
  })
})

describe('refusedStatus', () => {
  it('reads the status of a refused offer behind a transport error', () => {
    expect(refusedStatus(new Error('refused', { cause: new Response(null, { status: 410 }) }))).toBe(410)
    expect(refusedStatus(new Error('offline'))).toBeNull()
    expect(refusedStatus(undefined)).toBeNull()
  })
})

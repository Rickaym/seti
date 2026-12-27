import { describe, expect, it } from 'vitest'
import { shiftBetween } from '@/lib/motion'
import { firstTurnStarting, handOverDue, IDLE, launched, launchStep, PAINT_WAIT_MS, type Launch } from './launch'

const sending: Launch = { phase: 'sending', text: 'Fix the login' }
const created: Launch = { phase: 'created', text: 'Fix the login', taskId: 't1', title: 'Login fix', color: null }

describe('launchStep', () => {
  it('goes from idle to sending to created, keeping the message', () => {
    const next = launchStep(IDLE, { type: 'send', text: 'Fix the login' })
    expect(next).toEqual(sending)
    expect(launchStep(next, { type: 'created', taskId: 't1', title: 'Login fix', color: null })).toEqual(created)
  })

  it('returns to idle when the start fails, so the page can put the message back', () => {
    expect(launchStep(sending, { type: 'failed' })).toBe(IDLE)
  })

  it('ignores events out of turn', () => {
    expect(launchStep(sending, { type: 'send', text: 'again' })).toBe(sending)
    expect(launchStep(IDLE, { type: 'created', taskId: 't1', title: 'x', color: null })).toBe(IDLE)
    expect(launchStep(created, { type: 'failed' })).toBe(created)
    expect(launchStep(created, { type: 'send', text: 'more' })).toBe(created)
  })

  it('resets to a fresh page from any state', () => {
    expect(launchStep(created, { type: 'reset' })).toBe(IDLE)
    expect(launchStep(sending, { type: 'reset' })).toBe(IDLE)
  })

  it('reads as launched from the moment the message is sent', () => {
    expect(launched(IDLE)).toBe(false)
    expect(launched(sending)).toBe(true)
    expect(launched(created)).toBe(true)
  })
})

describe('handOverDue', () => {
  it('waits for the name to be written', () => {
    expect(handOverDue(true, false, PAINT_WAIT_MS)).toBe(false)
  })

  it('hands over once the agent view shows its messages', () => {
    expect(handOverDue(true, true, 0)).toBe(true)
    expect(handOverDue(false, true, 0)).toBe(false)
  })

  it('hands over after the wait even if the agent view is still loading', () => {
    expect(handOverDue(false, true, PAINT_WAIT_MS)).toBe(true)
  })
})

describe('firstTurnStarting', () => {
  it('holds while a running agent has only the user messages', () => {
    expect(firstTurnStarting(true, [{ kind: 'prompt' }], 0)).toBe(true)
    expect(firstTurnStarting(true, [{ kind: 'prompt' }, { kind: 'prompt' }], 0)).toBe(true)
  })

  it('holds before the first message has a row', () => {
    expect(firstTurnStarting(true, [], 1)).toBe(true)
  })

  it('ends once the agent writes anything, and never shows for an idle or empty agent', () => {
    expect(firstTurnStarting(true, [{ kind: 'prompt' }, { kind: 'sdk' }], 0)).toBe(false)
    expect(firstTurnStarting(false, [{ kind: 'prompt' }], 0)).toBe(false)
    expect(firstTurnStarting(true, [], 0)).toBe(false)
  })
})

describe('shiftBetween', () => {
  it('is the move from where an element is back to where it was', () => {
    expect(shiftBetween({ left: 10, top: 300 }, { left: 10, top: 760 })).toEqual({ x: 0, y: -460 })
  })
})

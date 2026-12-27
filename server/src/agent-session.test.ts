import { afterEach, describe, expect, it, vi } from 'vitest'
import { LiveSession } from './agent-session.js'

const noEvents = { [Symbol.asyncIterator]: () => ({ next: async () => new Promise<never>(() => undefined) }) }

/** A session in a turn, on a runtime that accepts an interrupt and does no more than that. */
function working() {
  const close = vi.fn()
  const interrupt = vi.fn(async () => Promise.resolve())
  const session = new LiveSession([])
  session.attach({ events: noEvents, interrupt, close })
  session.send({ text: 'hold on', images: [] }, 1)
  return { session, interrupt, close }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('an interrupted turn', () => {
  it('closes the session when the runtime does not end the turn within five seconds', async () => {
    vi.useFakeTimers()
    const { session, interrupt, close } = working()
    session.interrupt('stop')
    expect(interrupt).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(4999)
    expect(close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(close).toHaveBeenCalledOnce()
    expect(session.closed).toBe(true)
  })

  it('keeps the session when the turn ends in time', async () => {
    vi.useFakeTimers()
    const { session, close } = working()
    session.interrupt('stop')
    await vi.advanceTimersByTimeAsync(1000)
    session.endTurn()
    session.turnReported()
    await vi.advanceTimersByTimeAsync(5000)
    expect(close).not.toHaveBeenCalled()
  })
})

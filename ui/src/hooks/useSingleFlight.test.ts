import { describe, expect, it, vi } from 'vitest'
import { singleFlight } from './useSingleFlight'

/** An action that settles when the test says so. */
function held() {
  const gate: { settle?: (worked: boolean) => void } = {}
  const action = vi.fn(
    async () =>
      new Promise<boolean>((resolve) => {
        gate.settle = resolve
      }),
  )
  return {
    action,
    settle: (worked: boolean) => {
      gate.settle?.(worked)
    },
  }
}

describe('singleFlight', () => {
  it('runs the action once when two activations arrive before it settles', async () => {
    const pending: boolean[] = []
    const run = singleFlight((value) => pending.push(value))
    const { action, settle } = held()
    const first = run(action)
    const second = run(action)
    expect(action).toHaveBeenCalledTimes(1)
    expect(await second).toBeNull()
    settle(true)
    expect(await first).toBe(true)
    expect(pending).toEqual([true, false])
  })

  it('lets the action run again after it failed', async () => {
    const run = singleFlight(() => undefined)
    const { action, settle } = held()
    const failed = run(action)
    settle(false)
    expect(await failed).toBe(false)
    const retry = run(action)
    expect(action).toHaveBeenCalledTimes(2)
    settle(true)
    expect(await retry).toBe(true)
  })

  it('re-enables after the action throws', async () => {
    const run = singleFlight(() => undefined)
    await expect(run(async () => Promise.reject(new Error('down')))).rejects.toThrow('down')
    expect(await run(async () => Promise.resolve(true))).toBe(true)
  })
})

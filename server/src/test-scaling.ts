import { expect } from 'vitest'

const STEP = 16
const RUNS = 3

/** The least CPU time one of a few runs took on this thread, so waiting for a core counts nothing. */
function cpuTime(run: () => void): number {
  const times = Array.from({ length: RUNS }, () => {
    const before = process.threadCpuUsage()
    run()
    const { user, system } = process.threadCpuUsage(before)
    return user + system
  })
  return Math.min(...times)
}

/**
 * Checks that the work grows with its input: 16 times the input costs 16 times the work when it
 * is linear and 256 times when it is quadratic, so the bound of 64 stands four times from both.
 */
export function expectLinear(work: (size: number) => () => void, size: number): void {
  const large = cpuTime(work(size * STEP))
  const small = cpuTime(work(size))
  expect(large / small, `the cost of ${String(STEP)} times the input`).toBeLessThan(STEP * Math.sqrt(STEP))
}

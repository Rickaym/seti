import { describe, expect, it } from 'vitest'
import { Batcher, Gate } from './job-gates.js'

const tick = async () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 5)
  })

describe('a gate', () => {
  it('runs at most its width at once, the rest in the order they came', async () => {
    const gate = new Gate(2)
    const counts = { now: 0, most: 0 }
    const order: number[] = []
    await Promise.all(
      Array.from({ length: 7 }, async (_, i) =>
        gate.run(async () => {
          order.push(i)
          counts.now += 1
          counts.most = Math.max(counts.most, counts.now)
          await tick()
          counts.now -= 1
        }),
      ),
    )
    expect(counts.most).toBe(2)
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('frees its place when a job fails', async () => {
    const gate = new Gate(1)
    await expect(gate.run(async () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(await gate.run(async () => Promise.resolve('next'))).toBe('next')
  })
})

describe('a batcher', () => {
  it('puts the items that come while a batch runs into the next batch together', async () => {
    const batches: number[][] = []
    const batcher = new Batcher<number, string>(async (items) => {
      batches.push([...items])
      await tick()
      return items.map((item) => `#${String(item)}`)
    })
    const first = batcher.add(1)
    const rest = [2, 3, 4].map(async (item) => batcher.add(item))
    expect(await Promise.all([first, ...rest])).toEqual(['#1', '#2', '#3', '#4'])
    expect(batches).toEqual([[1], [2, 3, 4]])
  })

  it('fails every item of a batch that fails, and goes on with the next', async () => {
    let calls = 0
    const batcher = new Batcher<number, number>(async (items) => {
      calls += 1
      return calls === 1 ? Promise.reject(new Error('broken')) : [...items]
    })
    await expect(batcher.add(1)).rejects.toThrow('broken')
    expect(await batcher.add(2)).toBe(2)
  })
})

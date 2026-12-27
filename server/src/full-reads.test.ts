import { expect, it } from 'vitest'
import { fullRead, hurryFullRead } from './full-reads.js'

/** A read that ends when told to, with the order reads started in. */
function reads() {
  const started: string[] = []
  const ends = new Map<string, () => void>()
  const start = async (taskId: string) =>
    fullRead(taskId, async () => {
      started.push(taskId)
      await new Promise<void>((resolve) => ends.set(taskId, resolve))
    })
  const end = async (taskId: string) => {
    ends.get(taskId)?.()
    await new Promise((resolve) => setImmediate(resolve))
  }
  return { started, start, end }
}

it('reads three transcripts at once, and the one asked for last goes next', async () => {
  const { started, start, end } = reads()
  const all = ['a', 'b', 'c', 'd', 'e', 'f'].map(start)
  expect(started).toEqual(['a', 'b', 'c'])

  hurryFullRead('d')
  await end('a')
  expect(started).toEqual(['a', 'b', 'c', 'd'])
  await end('b')
  await end('c')
  expect(started).toEqual(['a', 'b', 'c', 'd', 'f', 'e'])
  await end('d')
  await end('e')
  await end('f')
  await Promise.all(all)

  const later = start('g')
  expect(started.at(-1)).toBe('g')
  await end('g')
  await later
})

it('frees its slot when a read fails', async () => {
  const failed = async () => Promise.reject(new Error('no database'))
  await Promise.all(['a', 'b', 'c', 'd'].map(async (id) => expect(fullRead(id, failed)).rejects.toThrow('no database')))
  let ran = false
  await fullRead('e', async () => {
    ran = true
    return Promise.resolve()
  })
  expect(ran).toBe(true)
})

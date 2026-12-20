import { expect, it } from 'vitest'
import { finishSshRefresh } from './ssh-refresh.js'

it('finishes every key change before refreshing aliases, even after an agent fails', async () => {
  const applied: string[] = []
  const failure = new Error('agent offline')
  await expect(
    finishSshRefresh(
      () => [
        Promise.reject(failure),
        Promise.resolve().then(() => {
          applied.push('keys')
        }),
      ],
      () => [
        Promise.resolve().then(() => {
          applied.push('aliases')
        }),
      ],
    ),
  ).rejects.toBe(failure)
  expect(applied).toEqual(['keys', 'aliases'])
})

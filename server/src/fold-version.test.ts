import { expect, it } from 'vitest'
import { foldVersion } from './fold-version.js'

it('names the folding code by its sources, the same each time', async () => {
  const version = await foldVersion()
  expect(version).toMatch(/^[0-9a-f]{16}$/)
  expect(await foldVersion()).toBe(version)
})

import { describe, expect, it } from 'vitest'
import { dfBytes } from './budget.js'

describe("an engine's storage", () => {
  it('adds the sizes docker system df prints', () => {
    expect(dfBytes('1.5GB\n200MB\n0B\n12.3kB (100%)\n')).toBe(1.5e9 + 2e8 + 12300)
  })
})

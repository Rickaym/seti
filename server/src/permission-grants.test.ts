import { describe, expect, it } from 'vitest'
import { callHash, nestedPast } from './permission-grants.js'

const nested = (depth: number): unknown => {
  let value: unknown = 1
  for (let at = 0; at < depth; at++) {
    value = [value]
  }
  return value
}

describe('callHash', () => {
  it('reads equal arguments the same whatever their key order', () => {
    expect(callHash('reply', { a: 1, b: { d: 2, c: 3 } })).toBe(callHash('reply', { b: { c: 3, d: 2 }, a: 1 }))
  })

  it('hashes arguments nested past its limit without throwing, telling different ones apart', () => {
    const deep = callHash('reply', { x: nested(300) })
    expect(deep).toMatch(/^[0-9a-f]{64}$/)
    expect(callHash('reply', { x: nested(301) })).not.toBe(deep)
    expect(callHash('reply', { x: nested(300) })).toBe(deep)
    expect(callHash('reply', { x: nested(200_000) })).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('nestedPast', () => {
  it('measures nesting without recursion, however deep', () => {
    expect(nestedPast({ x: nested(3) }, 64)).toBe(false)
    expect(nestedPast({ x: nested(64) }, 64)).toBe(true)
    expect(nestedPast(nested(200_000), 64)).toBe(true)
    expect(nestedPast('text', 0)).toBe(false)
  })
})

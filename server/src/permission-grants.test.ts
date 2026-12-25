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

  it('refuses arguments nested past its limit with an error, never a stack overflow', () => {
    expect(() => callHash('reply', { x: nested(20_000) })).toThrow(RangeError)
    expect(() => callHash('reply', { x: nested(20_000) })).toThrow(/nested more than/)
  })
})

describe('nestedPast', () => {
  it('measures nesting without recursion, however deep', () => {
    expect(nestedPast({ x: nested(3) }, 64)).toBe(false)
    expect(nestedPast({ x: nested(64) }, 64)).toBe(true)
    expect(nestedPast(nested(200_000), 64)).toBe(true)
  })
})

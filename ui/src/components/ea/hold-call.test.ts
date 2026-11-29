import { describe, expect, it } from 'vitest'
import { appHoldsCalls } from './hold-call'

function marks() {
  const kept = new Map<string, string>()
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => {
      kept.set(key, value)
    },
  }
}

describe('appHoldsCalls', () => {
  it('learns it from the app launch and keeps it for the tab', () => {
    const tab = marks()
    expect(appHoldsCalls(new URL('https://seti.example/?app=call#ea'), tab)).toBe(true)
    expect(appHoldsCalls(new URL('https://seti.example/#ea'), tab)).toBe(true)
  })

  it('stays off in a browser or an older app', () => {
    expect(appHoldsCalls(new URL('https://seti.example/#ea'), marks())).toBe(false)
    expect(appHoldsCalls(new URL('https://seti.example/?view=needs-you'), null)).toBe(false)
  })
})

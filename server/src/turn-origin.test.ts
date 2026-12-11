import {
  announcesFinished,
  chainOrigin,
  EA_AUTHOR,
  promptOrigin,
  SETI_AUTHOR,
  TURN_ORIGINS,
  turnAttention,
  type TurnOrigin,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'

describe('turn origins', () => {
  it("names who wrote each kind of prompt, and only the user's own hand is the user", () => {
    expect(promptOrigin({})).toBe('user')
    expect(promptOrigin({ from: undefined, auto: false })).toBe('user')
    expect(promptOrigin({ auto: true })).toBe('updates')
    expect(promptOrigin({ from: EA_AUTHOR })).toBe('ea')
    expect(promptOrigin({ from: 'agent "Release helper"' })).toBe('agent')
    expect(promptOrigin({ from: 'the weather mod' })).toBe('mod')
    expect(promptOrigin({ from: SETI_AUTHOR })).toBe('seti')
    expect(promptOrigin({ from: 'someone new' })).toBe('agent')
  })

  it("takes the user's part over any other in one turn, else its first part, else background", () => {
    expect(chainOrigin([])).toBe('background')
    expect(chainOrigin(['updates', 'agent'])).toBe('updates')
    expect(chainOrigin(['updates', 'user'])).toBe('user')
    expect(chainOrigin(['seti', 'user', 'ea'])).toBe('user')
  })

  it('announces a finished turn only for the user, and never for an unknown origin', () => {
    const announced = TURN_ORIGINS.filter((origin) => announcesFinished(origin))
    expect(announced).toEqual(['user'])
    expect(announcesFinished(null)).toBe(false)
  })

  it.each(TURN_ORIGINS.map((origin) => [origin, origin === 'user' ? 'finished' : null] as const))(
    'a turn from %s that ends idle raises %s',
    (origin: TurnOrigin, kind) => {
      expect(turnAttention('idle', 'idle', origin)).toBe(kind)
      expect(turnAttention('idle', 'complete', origin)).toBe(kind)
      expect(turnAttention('idle', 'running', origin)).toBeNull()
      expect(turnAttention('running', 'running', origin)).toBeNull()
    },
  )

  it.each([...TURN_ORIGINS, null])('needs you notifies whatever started the turn (%s)', (origin) => {
    expect(turnAttention('error', 'error', origin)).toBe('needs_you')
    expect(turnAttention('interrupted', 'interrupted', origin)).toBe('needs_you')
    expect(turnAttention('idle', 'asking', origin)).toBe('needs_you')
    expect(turnAttention('running', 'blocked', origin)).toBe('needs_you')
  })
})

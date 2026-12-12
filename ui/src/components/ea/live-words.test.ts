import { describe, expect, it } from 'vitest'
import { callReducer, initialCallState, type CallAction, type CallState } from './call-state'
import { spokenState } from './live-words'

const run = (actions: CallAction[], from: CallState = initialCallState) => actions.reduce(callReducer, from)

const connected = run([
  { type: 'connecting', auto: false },
  { type: 'connected', at: 1 },
])

describe('spokenState', () => {
  it('says nothing while the EA is quiet', () => {
    expect(spokenState(connected, false)).toBe('')
  })

  it('names the call state, and keeps who is speaking to the sound itself', () => {
    expect(spokenState(run([{ type: 'connecting', auto: false }]), true)).toBe('EA Connecting')
    expect(spokenState(connected, true)).toBe('EA Listening')
    expect(spokenState(run([{ type: 'user-speaking', speaking: true, at: 2 }], connected), true)).toBe('EA Listening')
    expect(spokenState(run([{ type: 'bot-speaking', speaking: true, at: 2 }], connected), true)).toBe('EA Listening')
    expect(spokenState(run([{ type: 'mic', on: false }], connected), true)).toBe('EA Mic muted')
  })

  it('says the EA waits for a click before a call is on', () => {
    expect(spokenState(initialCallState, true)).toBe('EA waits for a click to listen')
  })
})

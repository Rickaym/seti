import { describe, expect, it } from 'vitest'
import { createSignInResults, createSignInStates, type PendingSignIn } from './mcp-direct-state.js'

const pending = (overrides: Partial<PendingSignIn<string>> = {}): PendingSignIn<string> => ({
  owner: 'session:a',
  server: 'tracker',
  scope: 'repo:',
  returnTo: '/#settings/mcp',
  plan: 'plan-1',
  ...overrides,
})

const clock = () => {
  let at = 1_000_000
  return { now: () => at, pass: (ms: number) => (at += ms) }
}

describe('createSignInStates', () => {
  it('issues an unguessable state that its owner can use once', () => {
    const states = createSignInStates<string>(600_000)
    const state = states.issue(pending())
    expect(state).toMatch(/^[\w-]{43}$/)
    expect(states.take(state, 'session:a')).toEqual({ ok: true, pending: pending() })
    expect(states.take(state, 'session:a')).toEqual({ ok: false, reason: 'unknown' })
  })

  it('refuses a state it never issued', () => {
    const states = createSignInStates<string>()
    states.issue(pending())
    expect(states.take('made-up', 'session:a')).toEqual({ ok: false, reason: 'unknown' })
  })

  it('refuses a state once its time is up, and forgets it', () => {
    const time = clock()
    const states = createSignInStates<string>(600_000, time.now)
    const state = states.issue(pending())
    time.pass(600_000)
    expect(states.take(state, 'session:a')).toEqual({ ok: false, reason: 'expired' })
    expect(states.take(state, 'session:a')).toEqual({ ok: false, reason: 'unknown' })
  })

  it('accepts a state just inside its time', () => {
    const time = clock()
    const states = createSignInStates<string>(600_000, time.now)
    const state = states.issue(pending())
    time.pass(599_999)
    expect(states.take(state, 'session:a').ok).toBe(true)
  })

  it('refuses another browser session and leaves the state for its owner', () => {
    const states = createSignInStates<string>()
    const state = states.issue(pending())
    expect(states.take(state, 'session:b')).toEqual({ ok: false, reason: 'other_session' })
    expect(states.take(state, 'local')).toEqual({ ok: false, reason: 'other_session' })
    expect(states.take(state, 'session:a').ok).toBe(true)
  })

  it('keeps the server and scope it was issued for, whatever the callback says', () => {
    const states = createSignInStates<string>()
    const forAgent = states.issue(pending({ server: 'wiki', scope: 'task:t1', plan: 'plan-agent' }))
    const forRepo = states.issue(pending({ server: 'wiki', scope: 'repo:r1', plan: 'plan-repo' }))
    const taken = states.take(forAgent, 'session:a')
    expect(taken.ok && [taken.pending.server, taken.pending.scope, taken.pending.plan]).toEqual([
      'wiki',
      'task:t1',
      'plan-agent',
    ])
    const other = states.take(forRepo, 'session:a')
    expect(other.ok && other.pending.scope).toBe('repo:r1')
  })

  it('replaces an earlier sign-in of the same server, scope and owner', () => {
    const states = createSignInStates<string>()
    const first = states.issue(pending())
    const second = states.issue(pending({ plan: 'plan-2' }))
    const someoneElse = states.issue(pending({ owner: 'session:b' }))
    expect(states.take(first, 'session:a')).toEqual({ ok: false, reason: 'unknown' })
    expect(states.take(second, 'session:a').ok).toBe(true)
    expect(states.take(someoneElse, 'session:b').ok).toBe(true)
  })
})

describe('createSignInResults', () => {
  const result = { owner: 'session:a', title: 'Signed in to tracker', message: null, returnTo: '/' }

  it('shows a result to its owner only, until it expires', () => {
    const time = clock()
    const results = createSignInResults(600_000, time.now)
    const id = results.put(result)
    expect(results.read(id, 'session:b')).toBeNull()
    expect(results.read(id, 'session:a')).toEqual(result)
    time.pass(600_000)
    expect(results.read(id, 'session:a')).toBeNull()
  })

  it('gives a result once, to its owner only, and lets another owner take nothing', () => {
    const time = clock()
    const results = createSignInResults(120_000, time.now)
    const id = results.put(result)
    expect(results.take(id, 'session:b')).toBeNull()
    expect(results.take(id, 'session:a')).toEqual(result)
    expect(results.take(id, 'session:a')).toBeNull()
    const late = results.put(result)
    time.pass(120_000)
    expect(results.take(late, 'session:a')).toBeNull()
  })
})

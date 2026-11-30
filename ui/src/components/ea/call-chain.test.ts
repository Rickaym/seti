import { describe, expect, it } from 'vitest'
import { chainLines } from './call-chain'

describe('chainLines', () => {
  it('says nothing before a call', () => {
    expect(chainLines(null)).toEqual([])
  })

  it('names each link of a held call', () => {
    const link = { notifications: 'granted', appHolds: true, holdAsked: true, userStarted: true } as const
    expect(chainLines({ ...link, notice: true })).toEqual([
      'App notifications: allowed',
      'Call notice: shown',
      'App hold: supported',
      'Mic service: asked at call start',
    ])
  })

  it('says why the app was not asked', () => {
    const auto = {
      notifications: 'granted',
      notice: true,
      appHolds: true,
      holdAsked: false,
      userStarted: false,
    } as const
    expect(chainLines(auto)[3]).toBe('Mic service: waiting for a tap (Seti joined on its own)')
    const blocked = { ...auto, notifications: 'denied', notice: false, userStarted: true } as const
    expect(chainLines(blocked)).toEqual([
      'App notifications: blocked',
      'Call notice: not shown',
      'App hold: supported',
      'Mic service: not asked (notifications off)',
    ])
    expect(chainLines({ ...blocked, appHolds: false })[2]).toBe('App hold: not in this app')
  })
})

import { describe, expect, it } from 'vitest'
import { chainLines } from './call-chain'

const APP = { notifications: 'granted', notice: false, appHolds: true, holdAsked: true, userStarted: true } as const
const HELD = { held: true, device: 'Pixel', notifies: true }

describe('chainLines', () => {
  it('says nothing before a call', () => {
    expect(chainLines(null)).toEqual([])
  })

  it('says the app showed the notice when the app holds the call', () => {
    expect(chainLines(APP, HELD, true)).toEqual([
      'App notifications: allowed',
      'Call notice: shown by the app',
      'App hold: supported',
      'Mic service: asked at call start',
      'App holds it now: Pixel',
    ])
    expect(chainLines({ ...APP, notice: true }, HELD, true)[1]).toBe('Call notice: shown')
  })

  it('leaves the notice out when the app no longer reports it', () => {
    expect(chainLines(APP, { held: false, device: null, notifies: null }, true)).toEqual([
      'App notifications: allowed',
      'App hold: supported',
      'Mic service: asked at call start',
      'App holds it now: no',
    ])
    expect(chainLines(APP, { ...HELD, notifies: null })[1]).toBe('App hold: supported')
  })

  it('names the step that failed when the app does not hold the call', () => {
    expect(chainLines(APP, { ...HELD, notifies: false })[1]).toBe('Call notice: not shown (notifications blocked)')
    const auto = { ...APP, holdAsked: false, userStarted: false } as const
    expect(chainLines(auto)[2]).toBe('Mic service: waiting for a tap (Seti joined on its own)')
    const blocked = { ...auto, notifications: 'denied', userStarted: true } as const
    expect(chainLines(blocked)).toEqual([
      'App notifications: blocked',
      'Call notice: not shown (notifications blocked)',
      'App hold: supported',
      'Mic service: not asked (notifications off)',
    ])
  })

  it('keeps the chain short without the app', () => {
    const page = { ...APP, appHolds: false, holdAsked: false } as const
    expect(chainLines(page)).toEqual(['App hold: no Seti app'])
    expect(chainLines({ ...page, notifications: 'denied' })).toEqual(['App hold: no Seti app'])
    expect(chainLines({ ...page, notice: true }, null, true)).toEqual([
      'Notifications: allowed',
      'Call notice: shown',
      'App hold: no Seti app',
    ])
    expect(chainLines({ ...page, notifications: 'denied' }, null, true)[1]).toBe(
      'Call notice: not shown (notifications blocked)',
    )
    expect(chainLines(page, null, true)[1]).toBe('Call notice: not shown')
  })
})

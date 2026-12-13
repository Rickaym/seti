import { describe, expect, it } from 'vitest'
import {
  autoQueueBlocker,
  isRunning,
  mirrorClosed,
  mirrorSession,
  sessionState,
  watchOpenSandboxIdle,
} from './session-mirror.js'

const state = (over: Partial<Parameters<typeof mirrorSession>[1]> = {}) => ({
  type: 'session.changed' as const,
  open: true,
  running: true,
  accepting: true,
  autoQueued: false,
  background: 0,
  ...over,
})

describe('session mirror', () => {
  it('names an open sandbox whose session has no turn running, at the end and in a snapshot', () => {
    const seen: string[] = []
    watchOpenSandboxIdle((taskId) => {
      seen.push(taskId)
    })
    mirrorSession('o1', state({ hostNetwork: true }))
    mirrorSession('o2', state({ running: false }))
    expect(seen).toEqual([])
    mirrorSession('o1', state({ hostNetwork: true, running: false, background: 1 }))
    mirrorSession('o3', state({ hostNetwork: true, running: false }))
    mirrorSession('o4', state({ hostNetwork: true, open: false, running: false }))
    expect(seen).toEqual(['o1', 'o3'])
  })

  it('reads a session as its node last reported it', () => {
    mirrorSession('m1', state({ background: 2 }))
    expect(isRunning('m1')).toBe(true)
    expect(sessionState('m1')).toEqual({ open: true, background: 2 })
    mirrorSession('m1', state({ open: false, running: false, accepting: false }))
    expect(isRunning('m1')).toBe(false)
    expect(sessionState('m1')).toEqual({ open: false, background: 0 })
  })

  it('reads a close the node confirmed as closed before the report of it arrives', () => {
    mirrorSession('m4', state({ running: false }))
    mirrorClosed('m4')
    expect(sessionState('m4').open).toBe(false)
    mirrorSession('m4', state({ open: false, running: false, accepting: false }))
    mirrorSession('m4', state({ running: false }))
    expect(sessionState('m4').open).toBe(true)
  })

  it('knows nothing of an agent without a session', () => {
    expect(isRunning('m2')).toBe(false)
    expect(sessionState('m2')).toEqual({ open: false, background: 0 })
    expect(autoQueueBlocker('m2')).toBeNull()
  })

  it('says why updates cannot queue for the running turn', () => {
    mirrorSession('m3', state({ accepting: false }))
    expect(autoQueueBlocker('m3')).toBe('The running turn is starting or being cut short')
    mirrorSession('m3', state({ autoQueued: true }))
    expect(autoQueueBlocker('m3')).toBe('Updates already wait for the running turn to end')
    expect(autoQueueBlocker('m3', true)).toBeNull()
    mirrorSession('m3', state())
    expect(autoQueueBlocker('m3')).toBeNull()
  })
})

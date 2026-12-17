import { describe, expect, it } from 'vitest'
import { callReducer, initialCallState, type CallAction, type CallState } from '@/components/ea/call-state'
import { chipLook } from './ea-chip'

const run = (actions: CallAction[], from: CallState = initialCallState) => actions.reduce(callReducer, from)

const connected = run([
  { type: 'connecting', auto: false },
  { type: 'connected', at: 1 },
])

const failed = (auto: boolean) =>
  run([
    { type: 'connecting', auto },
    { type: 'ended', at: 2, error: 'EA is not running: bot stopped', reason: 'bot-error', hidden: false },
  ])

describe('chipLook', () => {
  it('rests quiet and ready, with the way to start a call on its line', () => {
    expect(chipLook(initialCallState, null, false)).toEqual({
      tone: 'quiet',
      light: 'off',
      word: 'Ready',
      line: '',
      caption: false,
      name: 'EA, ready',
      fix: null,
    })
  })

  it('says a missing setup plainly as an off state of one row, its fix kept for the tooltip', () => {
    const down = chipLook(initialCallState, { kind: 'down', reason: 'stopped' }, false)
    expect(down).toMatchObject({
      tone: 'quiet',
      light: 'off',
      word: 'Not running',
      line: '',
      name: 'EA, not running',
      fix: 'Set it up in Settings, EA',
    })
    const keys = chipLook(failed(false), { kind: 'keys', missing: ['OPENAI_API_KEY'] }, false)
    expect(keys).toMatchObject({
      tone: 'quiet',
      light: 'off',
      word: 'Not set up',
      line: '',
      name: 'EA, not set up',
      fix: 'Add its keys in Settings, EA',
    })
  })

  it('turns red only for a call the user started that failed, with its error on the line', () => {
    expect(chipLook(failed(false), null, false)).toMatchObject({
      tone: 'fault',
      light: 'bad',
      word: 'Call failed',
      line: 'EA is not running: bot stopped',
      name: 'EA, call failed',
    })
    expect(chipLook(failed(true), null, false)).toMatchObject({ tone: 'quiet', word: 'Ready' })
  })

  it('names the live state and shows the latest line of the call', () => {
    expect(chipLook(run([{ type: 'connecting', auto: false }]), null, false)).toMatchObject({
      tone: 'live',
      light: 'busy',
      word: 'Connecting',
      line: 'Hang up with Ctrl+Shift+E',
      caption: false,
      name: 'EA, connecting',
    })
    expect(chipLook(connected, null, false)).toMatchObject({ word: 'Listening', name: 'EA, listening' })
    const speaking = run(
      [
        { type: 'bot-speaking', speaking: true, at: 2 },
        { type: 'caption', event: { type: 'bot-segment', segment: 1, spoken: 'Two tasks.', at: 3 } },
      ],
      connected,
    )
    expect(chipLook(speaking, null, false)).toMatchObject({
      word: 'EA speaking',
      line: 'EA: Two tasks.',
      caption: true,
      name: 'EA, speaking',
    })
  })

  it('waits for a click before a call is on', () => {
    expect(chipLook(initialCallState, null, true)).toMatchObject({
      tone: 'live',
      word: 'Waiting',
      name: 'EA, waiting for a click',
    })
  })
})

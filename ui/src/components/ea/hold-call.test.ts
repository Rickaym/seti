import { describe, expect, it } from 'vitest'
import { BACKGROUND_LINE } from './away'
import { APP_NOTIFY_OFF_LINE, appHold, backgroundLine, mayHold, notifications } from './hold-call'

function marks() {
  const kept = new Map<string, string>()
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => {
      kept.set(key, value)
    },
  }
}

describe('appHold', () => {
  it('learns the app and its notification permission from the launch, and keeps them for the tab', () => {
    const tab = marks()
    expect(appHold(new URL('https://seti.example/?app=call&app-notify=off#ea'), tab)).toEqual({ notifies: false })
    expect(appHold(new URL('https://seti.example/#ea'), tab)).toEqual({ notifies: false })
    expect(appHold(new URL('https://seti.example/?app=call&app-notify=on#ea'), tab)).toEqual({ notifies: true })
  })

  it('knows an app that does not report its permission, and nothing in a browser', () => {
    expect(appHold(new URL('https://seti.example/?app=call'), marks())).toEqual({ notifies: null })
    expect(appHold(new URL('https://seti.example/#ea'), marks())).toBeNull()
    expect(appHold(new URL('https://seti.example/?view=needs-you'), null)).toBeNull()
  })
})

describe('in the app', () => {
  it('takes the app permission over the page one, which can be stale', () => {
    expect(notifications({ notifies: false })).toBe('denied')
    expect(notifications({ notifies: true })).toBe('granted')
  })

  it('holds a call in an app that reports its permission, either way, and in an older app only with it', () => {
    expect(mayHold({ notifies: true })).toBe(true)
    expect(mayHold({ notifies: false })).toBe(true)
    expect(mayHold({ notifies: null })).toBe(false)
    expect(mayHold(null)).toBe(false)
  })

  it('says the call cannot show its notification, and nothing once the app holds the call', () => {
    expect(backgroundLine(true, { notifies: false })).toBe(APP_NOTIFY_OFF_LINE)
    expect(backgroundLine(true, { notifies: true })).toBeNull()
    expect(backgroundLine(true, { notifies: null })).toBe(BACKGROUND_LINE)
    expect(backgroundLine(true, null)).toBe(BACKGROUND_LINE)
    expect(backgroundLine(false, null)).toBeNull()
  })
})

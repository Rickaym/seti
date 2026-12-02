import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  chooseTerminal,
  pasteIntoTerminal,
  pasteTarget,
  pasteText,
  showPasteTerminal,
  type PasteTerminal,
} from './terminal-paste'

const hidden: (() => void)[] = []

function show(id: string, { bracketed = true, open = true } = {}) {
  const terminal = {
    paste: vi.fn<(text: string) => void>(),
    bracketed: () => bracketed,
    open: () => open,
    focus: vi.fn(),
  } satisfies PasteTerminal
  hidden.push(showPasteTerminal(id, terminal))
  return terminal
}

afterEach(() => {
  for (const hide of hidden.splice(0)) {
    hide()
  }
  vi.unstubAllGlobals()
})

describe('pasteTarget', () => {
  it('is the terminal the user chose while it shows, else the only one showing', () => {
    expect(pasteTarget()).toBeNull()
    show('a')
    expect(pasteTarget()).toBe('a')
    show('b')
    expect(pasteTarget()).toBeNull()
    chooseTerminal('b')
    expect(pasteTarget()).toBe('b')
    chooseTerminal('gone')
    expect(pasteTarget()).toBeNull()
  })
})

describe('pasteIntoTerminal', () => {
  it('types the text at the prompt without a newline after it, and focuses the terminal', () => {
    const terminal = show('a')
    expect(pasteIntoTerminal('a', 'oc get pods -n shop\r\n\n', true)).toEqual({ pasted: true })
    expect(terminal.paste).toHaveBeenCalledWith('oc get pods -n shop')
    expect(terminal.focus).toHaveBeenCalled()
  })

  it('pastes several lines only into a shell that turned on bracketed paste', () => {
    const bracketed = show('a')
    expect(pasteIntoTerminal('a', 'cd /tmp\nls', true)).toEqual({ pasted: true })
    expect(bracketed.paste).toHaveBeenCalledWith('cd /tmp\nls')
    hidden.splice(0).forEach((hide) => {
      hide()
    })
    const plain = show('a', { bracketed: false })
    expect(pasteIntoTerminal('a', 'cd /tmp\nls', true)).toMatchObject({ pasted: false, reason: 'lines' })
    expect(pasteIntoTerminal('a', 'ls -la', true)).toEqual({ pasted: true })
    expect(plain.paste).toHaveBeenCalledTimes(1)
  })

  it('refuses without a click or key press of the user, as from a timer or a message', () => {
    const terminal = show('a')
    vi.stubGlobal('navigator', { userActivation: { isActive: false } })
    expect(pasteIntoTerminal('a', 'ls')).toMatchObject({ pasted: false, reason: 'gesture' })
    vi.stubGlobal('navigator', {})
    expect(pasteIntoTerminal('a', 'ls')).toMatchObject({ pasted: false, reason: 'gesture' })
    vi.stubGlobal('navigator', { userActivation: { isActive: true } })
    expect(pasteIntoTerminal('a', 'ls')).toEqual({ pasted: true })
    expect(terminal.paste).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a terminal the user is not working in', 'b', 'ls', 'target'],
    ['a terminal that is not showing', 'gone', 'ls', 'target'],
    ['nothing', 'a', ' \n ', 'empty'],
    ['an escape sequence that would end the bracketed paste', 'a', 'ls\u001b[201~\nrm -r x', 'control'],
    ['a C1 control character', 'a', 'ls \u009b', 'control'],
  ])('refuses %s', (_name, id, text, reason) => {
    const a = show('a')
    const b = show('b')
    chooseTerminal('a')
    expect(pasteIntoTerminal(id, text, true)).toMatchObject({ pasted: false, reason })
    expect(a.paste).not.toHaveBeenCalled()
    expect(b.paste).not.toHaveBeenCalled()
  })

  it('refuses a terminal whose shell is not connected', () => {
    const terminal = show('a', { open: false })
    expect(pasteIntoTerminal('a', 'ls', true)).toMatchObject({ pasted: false, reason: 'closed' })
    expect(terminal.paste).not.toHaveBeenCalled()
  })
})

describe('pasteText', () => {
  it('keeps the inside of the text and drops what follows the last character', () => {
    expect(pasteText('  a\r\nb \n\n')).toBe('  a\nb')
  })
})

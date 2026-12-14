import { describe, expect, it } from 'vitest'
import {
  EMPTY_LIST,
  parseList,
  renamed,
  uniqueName,
  withAgents,
  withoutTerminal,
  withTerminal,
  type TerminalList,
} from './terminal-list'

const listOf = (...ids: string[]): TerminalList =>
  ids.reduce(
    (list, id) => withTerminal(list, { id, name: uniqueName(list.terminals, 'Terminal'), task: null }),
    EMPTY_LIST,
  )

describe('terminal list', () => {
  it('adds a terminal once and names it apart', () => {
    const list = listOf('a', 'b', 'c')
    expect(list.terminals.map((t) => t.name)).toEqual(['Terminal', 'Terminal 2', 'Terminal 3'])
    expect(withTerminal(list, { id: 'a', name: 'other', task: null })).toBe(list)
  })

  it('stops at 16 terminals', () => {
    const full = listOf(...Array.from({ length: 16 }, (_, n) => String(n)))
    expect(withTerminal(full, { id: 'x', name: 'x', task: null })).toBe(full)
  })

  it('drops a terminal, and keeps the list when it has no such terminal', () => {
    const list = withoutTerminal(listOf('a', 'b', 'c'), 'b')
    expect(list.terminals.map((t) => t.id)).toEqual(['a', 'c'])
    expect(withoutTerminal(list, 'gone')).toBe(list)
    expect(withoutTerminal(withoutTerminal(list, 'a'), 'c')).toEqual(EMPTY_LIST)
  })

  it('forgets the terminals of agents no longer active and keeps home ones', () => {
    const list: TerminalList = {
      terminals: [
        { id: 'a', name: 'Home', task: null },
        { id: 'b', name: 'Fix login', task: 't1' },
        { id: 'c', name: 'Gone', task: 't2' },
      ],
    }
    expect(withAgents(list, new Set(['t1'])).terminals.map((t) => t.id)).toEqual(['a', 'b'])
    expect(withAgents(list, new Set(['t1', 't2']))).toBe(list)
  })

  it('renames a terminal, keeping the old name for a blank one', () => {
    const list = renamed(listOf('a'), 'a', '  build  ')
    expect(list.terminals[0]?.name).toBe('build')
    expect(renamed(list, 'a', '   ')).toBe(list)
  })

  it('numbers repeated names and falls back to Terminal for a blank one', () => {
    expect(uniqueName(listOf('a', 'b').terminals, 'Terminal')).toBe('Terminal 3')
    expect(uniqueName([], ' ')).toBe('Terminal')
  })
})

describe('parseList', () => {
  it('reads back a stored list and drops what it cannot use', () => {
    const stored = listOf('a', 'b')
    expect(parseList(JSON.stringify({ ...stored, recent: 'a' }))).toEqual(stored)
    expect(parseList(JSON.stringify({ terminals: [{ id: 'a' }, 7], recent: 'x' }))).toEqual(EMPTY_LIST)
    expect(parseList('not json')).toEqual(EMPTY_LIST)
    expect(parseList(null)).toEqual(EMPTY_LIST)
  })

  it('takes the tabs of the old terminal dock as terminals', () => {
    const dock = {
      open: true,
      size: 'maximized',
      height: 480,
      tabs: [
        { id: 'a', name: 'Home', taskId: null, cwd: '/home/me', sandboxed: false },
        { id: 'b', name: 'Fix login', taskId: 't1', cwd: '/repo', sandboxed: true },
      ],
      active: 'b',
    }
    expect(parseList(JSON.stringify(dock))).toEqual({
      terminals: [
        { id: 'a', name: 'Home', task: null },
        { id: 'b', name: 'Fix login', task: 't1' },
      ],
    })
  })
})

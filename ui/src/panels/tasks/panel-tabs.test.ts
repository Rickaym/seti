import { describe, expect, it } from 'vitest'
import { stepTab, tabBadges, tabName, type TabCounts } from './panel-tabs'

const counts = (over: Partial<TabCounts> = {}): TabCounts => ({ running: 0, changed: null, notes: 0, ...over })

describe('tabName', () => {
  it('names Files and Terminal plainly', () => {
    expect(tabName('files', counts({ changed: 3 }))).toBe('Files')
    expect(tabName('terminal', counts({ running: 2 }))).toBe('Terminal')
  })

  it('says the running processes', () => {
    expect(tabName('processes', counts())).toBe('Processes')
    expect(tabName('processes', counts({ running: 2 }))).toBe('Processes, 2 running')
  })

  it('says the changed files and the notes still to send on Diff', () => {
    expect(tabName('diff', counts())).toBe('Diff')
    expect(tabName('diff', counts({ changed: 1 }))).toBe('Diff, 1 changed file')
    expect(tabName('diff', counts({ changed: 4, notes: 2 }))).toBe('Diff, 4 changed files, 2 notes')
    expect(tabName('diff', counts({ notes: 1 }))).toBe('Diff, 1 note')
  })
})

describe('tabBadges', () => {
  it('draws no badge for a zero count', () => {
    expect(tabBadges('diff', counts({ changed: 0 }))).toEqual([])
    expect(tabBadges('processes', counts())).toEqual([])
    expect(tabBadges('files', counts({ changed: 5, running: 5, notes: 5 }))).toEqual([])
  })

  it('draws the changed files and the notes on Diff, and the running processes', () => {
    expect(tabBadges('diff', counts({ changed: 4, notes: 2 }))).toEqual([
      { kind: 'count', count: 4 },
      { kind: 'notes', count: 2 },
    ])
    expect(tabBadges('processes', counts({ running: 3 }))).toEqual([{ kind: 'count', count: 3 }])
  })
})

describe('stepTab', () => {
  it('moves by arrows and wraps at the ends', () => {
    expect(stepTab(0, 'ArrowRight', 4)).toBe(1)
    expect(stepTab(3, 'ArrowRight', 4)).toBe(0)
    expect(stepTab(0, 'ArrowLeft', 4)).toBe(3)
  })

  it('jumps to the ends with Home and End, and ignores other keys', () => {
    expect(stepTab(2, 'Home', 4)).toBe(0)
    expect(stepTab(1, 'End', 4)).toBe(3)
    expect(stepTab(1, 'ArrowDown', 4)).toBeNull()
    expect(stepTab(0, 'ArrowRight', 0)).toBeNull()
  })
})

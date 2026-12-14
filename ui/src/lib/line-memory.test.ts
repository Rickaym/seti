import { describe, expect, it } from 'vitest'
import { createLineMemory } from '@/lib/line-memory'

const STILL = { kind: 'still' }

describe('line memory', () => {
  it('leaves a line seen for the first time this page load still', () => {
    const memory = createLineMemory()
    expect(memory.mounted('row:a', 'Review the PR', 0)).toEqual(STILL)
    expect(memory.mounted('row:b', null, 0)).toEqual(STILL)
  })

  it('leaves the same text still, as when polling returns it again', () => {
    const memory = createLineMemory()
    memory.mounted('row:a', 'Review the PR', 0)
    expect(memory.changed('row:a', 'Review the PR', 'Review the PR')).toEqual(STILL)
  })

  it('marks a real change, an appearance and a disappearance with the text it replaced', () => {
    const memory = createLineMemory()
    memory.mounted('row:a', null, 0)
    expect(memory.changed('row:a', null, 'Review the PR')).toEqual({ kind: 'changed', was: null })
    expect(memory.changed('row:a', 'Review the PR', 'Line up the hotfix pick')).toEqual({
      kind: 'changed',
      was: 'Review the PR',
    })
    expect(memory.changed('row:a', 'Line up the hotfix pick', null)).toEqual({
      kind: 'changed',
      was: 'Line up the hotfix pick',
    })
  })

  it('leaves a row remounted by a reorder still while its text stays the same', () => {
    const memory = createLineMemory()
    memory.mounted('row:a', 'Review the PR', 0)
    memory.left('row:a', 1000)
    expect(memory.mounted('row:a', 'Review the PR', 1001)).toEqual(STILL)
  })

  it('marks a row that moved because its text changed', () => {
    const memory = createLineMemory()
    memory.mounted('row:a', 'Review the PR', 0)
    memory.left('row:a', 1000)
    expect(memory.mounted('row:a', 'Line up the hotfix pick', 1001)).toEqual({
      kind: 'changed',
      was: 'Review the PR',
    })
  })

  it('leaves a line that comes back into view later still, whatever changed while away', () => {
    const memory = createLineMemory()
    memory.mounted('row:a', 'Review the PR', 0)
    memory.left('row:a', 1000)
    expect(memory.mounted('row:a', 'Line up the hotfix pick', 5000)).toEqual(STILL)
    expect(memory.changed('row:a', 'Line up the hotfix pick', 'Merge it')).toEqual({
      kind: 'changed',
      was: 'Line up the hotfix pick',
    })
  })

  it('keeps each place of the same agent apart', () => {
    const memory = createLineMemory()
    memory.mounted('row:a', 'Review the PR', 0)
    expect(memory.mounted('header:a', 'Line up the hotfix pick', 0)).toEqual(STILL)
  })
})

import type { ModFileSave } from '@seti/mod-api'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrawingDoc, type Unsaved, type UnsavedStore } from './drawing-doc.js'

/** A file on a fake disk, with the save Seti gives a viewer that saves. */
function disk(text: string) {
  const file = { text, hash: 'h0', n: 0 }
  const save = vi.fn<ModFileSave>(async (next, base) => {
    if (base !== file.hash) {
      return Promise.resolve(null)
    }
    file.n += 1
    file.text = next
    file.hash = `h${String(file.n)}`
    return Promise.resolve(file.hash)
  })
  const change = (next: string) => {
    file.n += 1
    file.text = next
    file.hash = `h${String(file.n)}`
  }
  return { file, save, change }
}

function memory(start: Unsaved | null = null): UnsavedStore & { value: Unsaved | null } {
  const store = {
    value: start,
    read: () => store.value,
    write: (unsaved: Unsaved | null) => {
      store.value = unsaved
    },
  }
  return store
}

function make(save: ModFileSave | null, unsaved = memory()): DrawingDoc {
  const doc = new DrawingDoc({ writable: save !== null, unsaved, delayMs: 1000, retryMs: 5000, errorText: String })
  doc.setSave(save)
  return doc
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('saving a drawing', () => {
  it('saves once editing pauses, against the version it loaded', async () => {
    const { file, save } = disk('a')
    const doc = make(save)
    expect(doc.open('a', 'h0')).toBe('a')
    doc.edit('b')
    doc.edit('c')
    expect(doc.get().status).toBe('unsaved')
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('c', 'h0')
    expect(file.text).toBe('c')
    expect(doc.get().status).toBe('saved')
  })

  it('takes the file it just saved, read back, as its own', async () => {
    const { save } = disk('a')
    const doc = make(save)
    doc.open('a', 'h0')
    doc.edit('b')
    await doc.flush()
    expect(doc.incoming('b', 'h1')).toBe('same')
  })

  it('keeps unsaved work in the browser until the save lands', async () => {
    const unsaved = memory()
    const { save } = disk('a')
    const doc = make(save, unsaved)
    doc.open('a', 'h0')
    doc.edit('b')
    expect(unsaved.value).toEqual({ text: 'b', baseHash: 'h0' })
    await doc.flush()
    expect(unsaved.value).toBeNull()
  })

  it('brings back unsaved work after a reload and saves it', async () => {
    const { file, save } = disk('a')
    const doc = make(save, memory({ text: 'b', baseHash: 'h0' }))
    expect(doc.open('a', 'h0')).toBe('b')
    await vi.advanceTimersByTimeAsync(0)
    expect(file.text).toBe('b')
  })

  it('retries a failed save and says why meanwhile', async () => {
    const { file, save } = disk('a')
    save.mockRejectedValueOnce(new Error('offline'))
    const doc = make(save)
    doc.open('a', 'h0')
    doc.edit('b')
    await vi.advanceTimersByTimeAsync(1000)
    expect(doc.get()).toEqual({ status: 'failed', failure: 'Error: offline' })
    await vi.advanceTimersByTimeAsync(5000)
    expect(file.text).toBe('b')
    expect(doc.get().status).toBe('saved')
  })

  it('never saves a read-only file', () => {
    const doc = make(null)
    doc.open('a', 'h0')
    doc.edit('b')
    expect(doc.get().status).toBe('readonly')
  })
})

describe('when the file changes on disk', () => {
  it('loads the new version into a clean canvas', () => {
    const { save } = disk('a')
    const doc = make(save)
    doc.open('a', 'h0')
    expect(doc.incoming('agent', 'h9')).toBe('load')
    expect(doc.get().status).toBe('saved')
  })

  it('asks before dropping unsaved work, and Reload takes the file', () => {
    const { save } = disk('a')
    const doc = make(save)
    doc.open('a', 'h0')
    doc.edit('mine')
    expect(doc.incoming('agent', 'h9')).toBe('changed')
    expect(doc.get().status).toBe('changed')
    expect(doc.canKeep()).toBe(true)
    expect(doc.takeTheirs()).toBe('agent')
    expect(doc.get().status).toBe('saved')
  })

  it('writes the canvas over the new version on Keep', async () => {
    const { file, save, change } = disk('a')
    const doc = make(save)
    doc.open('a', 'h0')
    doc.edit('mine')
    change('agent')
    doc.incoming(file.text, file.hash)
    await doc.keepMine()
    expect(file.text).toBe('mine')
    expect(doc.get().status).toBe('saved')
  })

  it('does not write over a change it has not seen yet', async () => {
    const { file, save, change } = disk('a')
    const doc = make(save)
    doc.open('a', 'h0')
    doc.edit('mine')
    change('agent')
    await doc.flush()
    expect(file.text).toBe('agent')
    expect(doc.get().status).toBe('changed')
    expect(doc.canKeep()).toBe(false)
  })

  it('offers Reload or Keep for unsaved work drawn on an older version', () => {
    const { save } = disk('agent')
    const doc = make(save, memory({ text: 'mine', baseHash: 'old' }))
    expect(doc.open('agent', 'h0')).toBe('mine')
    expect(doc.get().status).toBe('changed')
    expect(doc.takeTheirs()).toBe('agent')
  })
})

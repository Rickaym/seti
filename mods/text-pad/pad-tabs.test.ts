import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAVE_DELAY_MS } from './pad-store.js'
import { PadTabs, type LocalValues } from './pad-tabs.js'
import { deviceRequest, startPad } from './pad-test-kit.js'

/** A browser's storage in memory. */
function memoryLocal(values = new Map<string, string>()): LocalValues & { values: Map<string, string> } {
  return {
    values,
    read: (key) => values.get(key) ?? null,
    write: (key, value) => {
      if (value === null) {
        values.delete(key)
      } else {
        values.set(key, value)
      }
    },
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'failed')

const device = (pad: ReturnType<typeof startPad>, local = memoryLocal()) =>
  new PadTabs({ request: deviceRequest(pad), errorText: messageOf, local })

const names = (tabs: PadTabs) => tabs.get().pads.map((pad) => pad.name)

describe('the pads as tabs on a device', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens the single pad of before as its first tab, text untouched', async () => {
    const tabs = device(startPad('milk'))
    await tabs.refresh()
    expect(tabs.get()).toEqual({ pads: [{ id: 'pad', name: 'Pad' }], active: 'pad', failure: null, notice: null })
    expect(tabs.store('pad').get().text).toBe('milk')
  })

  it('brings back text the single pad failed to save before the upgrade', async () => {
    const local = memoryLocal(new Map([['seti.text-pad.unsaved', 'milk and eggs']]))
    const tabs = device(startPad('milk'), local)
    await tabs.refresh()
    expect(tabs.store('pad').get().text).toBe('milk and eggs')
  })

  it('saves each pad on its own and remembers the open tab in this browser', async () => {
    const server = startPad()
    const local = memoryLocal()
    const tabs = device(server, local)
    await tabs.refresh()
    tabs.store('pad').edit('first')
    await tabs.add()
    const second = tabs.get().active ?? ''
    expect(names(tabs)).toEqual(['Pad', 'Pad 2'])
    await vi.runOnlyPendingTimersAsync()
    tabs.store(second).edit('second')
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    const again = device(server, local)
    await again.refresh()
    expect(again.get().active).toBe(second)
    expect(again.store(second).get().text).toBe('second')
    await again.store('pad').refresh()
    expect(again.store('pad').get().text).toBe('first')
  })

  it('renames and moves a tab', async () => {
    const tabs = device(startPad())
    await tabs.refresh()
    await tabs.add()
    await tabs.rename(tabs.get().active ?? '', 'Work')
    await tabs.move(tabs.get().active ?? '', 0)
    expect(names(tabs)).toEqual(['Work', 'Pad'])
    await expect(tabs.rename('pad', 'work')).rejects.toThrow('A pad is already called Work')
  })

  it('closes a tab, opens its neighbour, and Undo brings it back with its text', async () => {
    const tabs = device(startPad())
    await tabs.refresh()
    await tabs.add()
    const work = tabs.get().active ?? ''
    await tabs.rename(work, 'Work')
    await tabs.add()
    tabs.select(work)
    tabs.store(work).edit('call the bank')
    const closed = await tabs.close(work)
    expect(closed).toEqual({ name: 'Work', text: 'call the bank', at: 1 })
    expect(names(tabs)).toEqual(['Pad', 'Pad 3'])
    expect(tabs.get().active).toBe(tabs.get().pads[1]?.id)
    await tabs.restore(closed)
    expect(names(tabs)).toEqual(['Pad', 'Work', 'Pad 3'])
    const back = tabs.get().active ?? ''
    await tabs.store(back).refresh()
    expect(tabs.store(back).get().text).toBe('call the bank')
  })

  it('keeps the last tab, and says why the list did not load', async () => {
    const tabs = device(startPad())
    await tabs.refresh()
    await expect(tabs.close('pad')).rejects.toThrow('There is always one pad')
    const broken = new PadTabs({
      request: async () => Promise.reject(new Error('offline')),
      errorText: messageOf,
      local: memoryLocal(),
    })
    await broken.refresh()
    expect(broken.get().failure).toBe('offline')
  })

  it('reads the first pad for Import pad, after saving what waits there', async () => {
    const tabs = device(startPad('one'))
    await tabs.refresh()
    tabs.store('pad').edit('one\noc get pods')
    await tabs.add()
    expect(await tabs.firstText()).toBe('one\noc get pods')
  })
})

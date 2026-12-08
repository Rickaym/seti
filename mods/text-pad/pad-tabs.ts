import { FIRST_PAD, movedTo, type PadTab } from './pad-index.js'
import { PadStore } from './pad-store.js'

/** What Undo needs to bring back a closed pad: its name, its text and its place. */
export interface ClosedPad {
  name: string
  text: string
  at: number
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** This browser's own storage, which keeps the open tab and text a failed save left behind. */
export interface LocalValues {
  read: (key: string) => string | null
  write: (key: string, value: string | null) => void
}

export interface PadTabsDeps {
  request: <T>(method: Method, path: string, body?: unknown) => Promise<T>
  errorText: (error: unknown) => string
  local: LocalValues
}

export interface TabsState {
  pads: PadTab[]
  /** The open tab's id, or null until the list first loads. */
  active: string | null
  /** Why the list last failed to load, until a load works. */
  failure: string | null
  /** A plain line under the pad, such as that the most pads are open, until the next tab change. */
  notice: string | null
}

const ACTIVE_KEY = 'seti.text-pad.active'

/** The first pad keeps the single pad's backup key, so text unsaved before tabs comes back. */
const backupKey = (id: string) => (id === FIRST_PAD.id ? 'seti.text-pad.unsaved' : `seti.text-pad.unsaved.${id}`)

const padPath = (id: string) => `/pads/${encodeURIComponent(id)}`

interface PadsAnswer {
  pads: PadTab[]
}

/**
 * The pads as tabs on this device: their list and order, the open one, which this browser
 * remembers, and one store per pad that saves it on its own.
 */
export class PadTabs {
  private state: TabsState = { pads: [], active: null, failure: null, notice: null }
  private readonly stores = new Map<string, PadStore>()
  private readonly listeners = new Set<() => void>()
  private readonly deps: PadTabsDeps

  constructor(deps: PadTabsDeps) {
    this.deps = deps
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly get = () => this.state

  /** The store of one pad, made the first time it is asked for. */
  store(id: string): PadStore {
    const known = this.stores.get(id)
    if (known !== undefined) {
      return known
    }
    const key = backupKey(id)
    const store = new PadStore({
      load: async () => (await this.deps.request<{ text: string }>('GET', padPath(id))).text,
      save: async (text) => {
        await this.deps.request('PUT', padPath(id), { text })
      },
      backup: {
        read: () => this.deps.local.read(key),
        write: (text) => {
          this.deps.local.write(key, text)
        },
      },
      errorText: this.deps.errorText,
    })
    this.stores.set(id, store)
    return store
  }

  /** Takes the server's list, keeps the open tab when it still exists, and refreshes that pad. */
  async refresh(): Promise<void> {
    try {
      const { pads } = await this.deps.request<PadsAnswer>('GET', '/pads')
      this.take(pads)
      this.set({ failure: null })
    } catch (error) {
      this.set({ failure: this.deps.errorText(error) })
      return
    }
    const { active } = this.state
    if (active !== null) {
      await this.store(active).refresh()
    }
  }

  say(notice: string | null): void {
    this.set({ notice })
  }

  select(id: string): void {
    if (!this.state.pads.some((pad) => pad.id === id)) {
      return
    }
    const { active } = this.state
    if (active !== null && active !== id) {
      void this.store(active).flush()
    }
    this.deps.local.write(ACTIVE_KEY, id)
    this.set({ active: id, notice: null })
    void this.store(id).refresh()
  }

  /** Adds a pad after the others with the next free name and opens it. */
  async add(): Promise<void> {
    const { pad, pads } = await this.deps.request<PadsAnswer & { pad: PadTab }>('POST', '/pads', {})
    this.set({ pads })
    this.select(pad.id)
  }

  async rename(id: string, name: string): Promise<void> {
    this.take((await this.deps.request<PadsAnswer>('PATCH', padPath(id), { name })).pads)
  }

  /** Moves a pad to place `at`, showing the new order at once and the server's when it fails. */
  async move(id: string, at: number): Promise<void> {
    this.set({ pads: movedTo(this.state.pads, id, at) })
    try {
      this.take((await this.deps.request<PadsAnswer>('PATCH', padPath(id), { at })).pads)
    } catch (error) {
      await this.refresh()
      throw error
    }
  }

  /** Deletes a pad after saving what waits, opens its neighbour and answers what Undo needs. */
  async close(id: string): Promise<ClosedPad> {
    await this.stores.get(id)?.flush()
    const answer = await this.deps.request<PadsAnswer & { deleted: ClosedPad }>('DELETE', padPath(id))
    const place = this.state.pads.findIndex((pad) => pad.id === id)
    const next = answer.pads[Math.min(Math.max(place, 0), answer.pads.length - 1)]
    if (this.state.active === id && next !== undefined) {
      this.select(next.id)
    }
    this.take(answer.pads)
    return answer.deleted
  }

  /** Brings a closed pad back where it was, with its name and text, and opens it. */
  async restore(closed: ClosedPad): Promise<void> {
    const { pad, pads } = await this.deps.request<PadsAnswer & { pad: PadTab }>('POST', '/pads', closed)
    this.set({ pads })
    this.select(pad.id)
  }

  /** The first pad's text as the server holds it, after saving what waits here. */
  async firstText(): Promise<string> {
    const { pads } = await this.deps.request<PadsAnswer>('GET', '/pads')
    const [first] = pads
    if (first === undefined) {
      return ''
    }
    await this.stores.get(first.id)?.flush()
    return (await this.deps.request<{ text: string }>('GET', padPath(first.id))).text
  }

  async flush(): Promise<void> {
    await Promise.all([...this.stores.values()].map(async (store) => store.flush()))
  }

  dispose(): void {
    for (const store of this.stores.values()) {
      store.dispose()
    }
    this.stores.clear()
    this.listeners.clear()
  }

  /** Takes a new list: drops the stores of pads that are gone and keeps a tab open. */
  private take(pads: PadTab[]): void {
    for (const [id, store] of this.stores) {
      if (!pads.some((pad) => pad.id === id)) {
        store.dispose()
        this.stores.delete(id)
        this.deps.local.write(backupKey(id), null)
      }
    }
    const has = (id: string | null) => id !== null && pads.some((pad) => pad.id === id)
    const remembered = this.deps.local.read(ACTIVE_KEY)
    let active = this.state.active
    if (!has(active)) {
      active = has(remembered) ? remembered : (pads[0]?.id ?? null)
    }
    this.set({ pads, active })
  }

  private set(next: Partial<TabsState>): void {
    this.state = { ...this.state, ...next }
    for (const listener of this.listeners) {
      listener()
    }
  }
}

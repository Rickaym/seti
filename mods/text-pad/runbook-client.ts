import type { UiModApi } from '@seti/mod-api'
import type { RunbookDraft, RunbookEntry } from './runbook-entries.js'

/** Whether the runbook palette shows, and the terminal it pastes into, chosen as it opened. */
export interface PaletteSnapshot {
  open: boolean
  target: string | null
}

/** The runbook palette's open state, shared by its chord, its commands and its overlay. */
export class RunbookPaletteState {
  private snapshot: PaletteSnapshot = { open: false, target: null }
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly get = (): PaletteSnapshot => this.snapshot

  /** Opens it for the terminal the user works in now, or closes it when it shows. */
  toggle(target: string | null): void {
    this.set(this.snapshot.open ? { open: false, target: null } : { open: true, target })
  }

  close(): void {
    this.set({ open: false, target: null })
  }

  private set(next: PaletteSnapshot): void {
    this.snapshot = next
    for (const listener of this.listeners) {
      listener()
    }
  }
}

/** What the server's secret scan found in a command, and the command with each one as `<token>`. */
export interface RunbookScan {
  found: { line: number; kind: string }[]
  replaced: string
}

interface Entries {
  entries: RunbookEntry[]
}

/** The runbook's routes, as the user's device calls them; `flushPad` saves what the pad holds. */
export function runbookClient(api: UiModApi, flushPad: () => Promise<void>) {
  const entries = async (call: Promise<Entries>) => (await call).entries
  return {
    load: async () => entries(api.request<Entries>('GET', '/runbook')),
    add: async (drafts: readonly RunbookDraft[]) =>
      entries(api.request<Entries>('POST', '/runbook', { entries: drafts })),
    change: async (id: string, draft: RunbookDraft) =>
      entries(api.request<Entries>('PUT', `/runbook/${encodeURIComponent(id)}`, draft)),
    remove: async (id: string) => entries(api.request<Entries>('DELETE', `/runbook/${encodeURIComponent(id)}`)),
    scan: async (command: string) => api.request<RunbookScan>('POST', '/runbook/scan', { command }),
    padText: async () => {
      await flushPad()
      return (await api.request<{ text: string }>('GET', '/text')).text
    },
  }
}

export type RunbookClient = ReturnType<typeof runbookClient>

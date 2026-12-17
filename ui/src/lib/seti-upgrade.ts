import type { SetiUpgradeRun, SetiUpgradeStatus } from '@seti/shared'
import { apiGet, apiPost, errorText, isUnreachable } from '@/api'
import { withStepUp } from '@/lib/passkeys'

/** How often the page asks how a running upgrade goes, and again while Seti restarts. */
const POLL_MS = 2000
/** The run this browser saw start or run, so the page after the restart tells how it ended. */
const WATCH_KEY = 'seti:upgrade-watch'

interface UpgradeState {
  status: SetiUpgradeStatus | null
  /** Seti does not answer while a run is on: it is restarting, and the page asks again. */
  reconnecting: boolean
  dialog: boolean
  /** The run the dialog shows the end of; null shows the confirm step. */
  following: string | null
}

let state: UpgradeState = { status: null, reconnecting: false, dialog: false, following: null }
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const endListeners = new Set<(run: SetiUpgradeRun) => void>()

function set(next: Partial<UpgradeState>): void {
  state = { ...state, ...next }
  for (const listener of listeners) {
    listener()
  }
}

export const upgradeStore = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  getSnapshot: () => state,
}

function watched(): string | null {
  try {
    return window.localStorage.getItem(WATCH_KEY)
  } catch {
    return null
  }
}

function watch(id: string | null): void {
  try {
    if (id === null) {
      window.localStorage.removeItem(WATCH_KEY)
    } else {
      window.localStorage.setItem(WATCH_KEY, id)
    }
  } catch {
    // Without storage the page after a restart cannot tell how the run ended; About still can.
  }
}

/** Calls `listener` once for each run that ends while this page or the last one watched it. */
export function onUpgradeEnded(listener: (run: SetiUpgradeRun) => void): () => void {
  endListeners.add(listener)
  return () => {
    endListeners.delete(listener)
  }
}

/** Tells the end of a run this browser watched, once, unless the dialog shows it already. */
function noteRun(run: SetiUpgradeRun | null): void {
  if (run?.outcome === 'running') {
    watch(run.id)
    return
  }
  const id = watched()
  if (id === null || run?.id !== id) {
    watch(null)
    return
  }
  watch(null)
  if (state.dialog && state.following === run.id) {
    return
  }
  for (const listener of endListeners) {
    listener(run)
  }
}

const schedule = () => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    void loadUpgrade()
  }, POLL_MS)
}

/** Asks how Update stands; keeps asking every two seconds while a run is on. */
export async function loadUpgrade(): Promise<void> {
  const watching = state.status?.run?.outcome === 'running' || watched() !== null
  try {
    const status = await apiGet<SetiUpgradeStatus>('/system/upgrade')
    set({ status, reconnecting: false })
    noteRun(status.run)
    if (status.run?.outcome === 'running') {
      schedule()
    }
  } catch (e) {
    if (watching && isUnreachable(e)) {
      set({ reconnecting: true })
      schedule()
    }
  }
}

/** Asks again after a reload only when this browser watched a run, so other pages ask nothing. */
export function resumeUpgradeWatch(): void {
  if (watched() !== null) {
    void loadUpgrade()
  }
}

export function openUpgrade(following: string | null = null): void {
  set({ dialog: true, following })
  void loadUpgrade()
}

export function closeUpgrade(): void {
  set({ dialog: false, following: null })
}

/** Starts the upgrade to the release the user read; Seti asks for a passkey first where it must. */
export async function startUpgrade(version: string): Promise<string | null> {
  try {
    const run = await withStepUp(async () => apiPost<SetiUpgradeRun>('/system/upgrade', { version }))
    const status = state.status ?? { unavailable: null, release: null, running_turns: 0, run: null }
    set({ status: { ...status, run }, following: run.id, reconnecting: false })
    watch(run.id)
    schedule()
    return null
  } catch (e) {
    return errorText(e)
  }
}

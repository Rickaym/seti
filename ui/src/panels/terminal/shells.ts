import type { TerminalStatus } from '@seti/shared'
import { apiPost, errorText, RequestError } from '@/api'
import { createPolledResource } from '@/lib/polled'
import { toast } from '@/lib/toast'

const POLL_MS = 15_000

/** Every shell the server runs for the user, with when it started. */
export const runningShells = createPolledResource<TerminalStatus[]>('/terminals', POLL_MS)

/** Terminals that may start a shell as they connect: new ones, or ones asked for a new shell. */
const fresh = new Set<string>()

/** Which terminals may start a shell, wherever they show: alone or in a layout. */
export const shellStarts = {
  allow: (id: string) => {
    fresh.add(id)
  },
  mayStart: (id: string) => fresh.has(id),
  /** The server started the shell, or the terminal closed; from now on it only reattaches. */
  done: (id: string) => {
    fresh.delete(id)
  },
}

/** Ends terminal `id`'s shell, then lists the running shells again; an ended one needs no stop. */
export async function stopShell(id: string): Promise<void> {
  shellStarts.done(id)
  try {
    await apiPost(`/terminals/${id}/stop`)
  } catch (e) {
    if (!(e instanceof RequestError && e.status === 404)) {
      toast.error(errorText(e))
    }
  } finally {
    runningShells.refresh()
  }
}

/**
 * How long a use told its master is ready holds a place on the master's connection while its
 * session opens, and how a run of logins that end at once without a session slows the next.
 */
export const pace = { reservationMs: 10_000, emptyLoginMs: 10_000, backoffMs: 60_000, maxBackoffMs: 3_600_000 }

/** Uses told a master is ready whose sessions have not shown yet, oldest first. */
export interface Reservations {
  times: number[]
  /** The master's count of session channels asked for when they were last matched against it. */
  seen: number
}

export const noReservations = (): Reservations => ({ times: [], seen: 0 })

/** The reservations still waiting: each session asked for, refused or not, claims the oldest. */
export function waiting(reservations: Reservations, opened: number, now: number): Reservations {
  const claimed = Math.max(0, opened - reservations.seen)
  const times = reservations.times.slice(claimed).filter((at) => now - at < pace.reservationMs)
  return { times, seen: opened }
}

/** Logins in a row that ended at once without serving a session, and until when the next waits. */
export interface Backoff {
  empty: number
  until: number
}

export const noBackoff = (): Backoff => ({ empty: 0, until: 0 })

/** The back-off after a login ended: three empty ones in a row start it, a session resets it. */
export function afterLogin(backoff: Backoff, served: boolean, livedMs: number, now: number): Backoff {
  if (served) {
    return noBackoff()
  }
  if (livedMs > pace.emptyLoginMs) {
    return backoff
  }
  const empty = backoff.empty + 1
  const wait = empty < 3 ? 0 : Math.min(pace.backoffMs * 2 ** (empty - 3), pace.maxBackoffMs)
  return { empty, until: wait === 0 ? backoff.until : now + wait }
}

/** A running master as the pace of its uses sees it: its sessions and the places held on it. */
interface Held {
  usage: { active: number; opened: number }
  reservations: Reservations
}

/** The master's sessions still open and the uses told it is ready whose sessions have not shown. */
export function inUse(master: Held): { open: number; held: number } {
  Object.assign(master.reservations, waiting(master.reservations, master.usage.opened, Date.now()))
  return { open: master.usage.active, held: master.reservations.times.length }
}

/** Waits, `waitMs` at most, until no session runs on the master and no use holds a place on it. */
export async function quiet(master: Held, waitMs: number): Promise<boolean> {
  const started = Date.now()
  for (let now = inUse(master); now.open + now.held > 0; now = inUse(master)) {
    if (Date.now() - started >= waitMs) {
      return false
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return true
}

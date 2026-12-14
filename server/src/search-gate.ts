/** Searches across agents that run at once; each holds at most one pooled connection. */
export const SEARCHES_RUNNING = 2
/** Searches that wait for a turn; a newer one takes the place of the oldest. */
const SEARCHES_WAITING = 2

/** The search never ran: a newer one took its place, or its caller went away while it waited. */
export class SearchSkipped extends Error {}

interface Waiter {
  start: () => void
  skip: () => void
}

let running = 0
const waiting: Waiter[] = []

function release(): void {
  const next = waiting.shift()
  if (next === undefined) {
    running -= 1
    return
  }
  next.start()
}

async function turn(signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw new SearchSkipped('The search was called off')
  }
  if (running < SEARCHES_RUNNING) {
    running += 1
    return
  }
  await new Promise<void>((resolve, reject) => {
    const waiter: Waiter = {
      start: resolve,
      skip: () => {
        reject(new SearchSkipped('Seti is running other searches. Search again in a moment.'))
      },
    }
    signal.addEventListener(
      'abort',
      () => {
        const at = waiting.indexOf(waiter)
        if (at !== -1) {
          waiting.splice(at, 1)
          reject(new SearchSkipped('The search was called off'))
        }
      },
      { once: true },
    )
    waiting.push(waiter)
    if (waiting.length > SEARCHES_WAITING) {
      waiting.shift()?.skip()
    }
  })
}

/** Runs `search` once fewer than SEARCHES_RUNNING searches run, so search holds a fixed share. */
export async function inSearchTurn<T>(signal: AbortSignal, search: () => Promise<T>): Promise<T> {
  await turn(signal)
  try {
    return await search()
  } finally {
    release()
  }
}

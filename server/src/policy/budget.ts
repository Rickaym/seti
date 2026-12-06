/** Thrown inside a budgeted run once its time is up, to stop it where it stands. */
class OverBudget extends Error {}

/** How many calls of `spend` pass between looks at the clock. */
const LOOK_EVERY = 4096

let deadline = Infinity
let ticks = 0

/** Marks a step of work; inside a budgeted run that is out of time, it stops the run. */
export function spend(): void {
  ticks += 1
  if (ticks % LOOK_EVERY === 0 && performance.now() > deadline) {
    throw new OverBudget()
  }
}

/** Runs synchronous work that calls `spend`, or returns null once it takes longer than `ms`. */
export function withinBudget<T>(ms: number, work: () => T): T | null {
  const outer = deadline
  deadline = Math.min(outer, performance.now() + ms)
  try {
    return work()
  } catch (e) {
    if (e instanceof OverBudget) {
      return null
    }
    throw e
  } finally {
    deadline = outer
  }
}

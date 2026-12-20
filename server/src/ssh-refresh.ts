/** Drain each phase before starting the next, even when one agent is unavailable. */
export async function finishSshRefresh(...phases: (() => Promise<void>[])[]): Promise<void> {
  const failures: unknown[] = []
  for (const phase of phases) {
    for (const result of await Promise.allSettled(phase())) {
      if (result.status === 'rejected') {
        failures.push(result.reason)
      }
    }
  }
  if (failures.length === 1) {
    throw failures[0]
  }
  if (failures.length > 1) {
    throw new AggregateError(failures, 'Some SSH access changes could not be applied')
  }
}

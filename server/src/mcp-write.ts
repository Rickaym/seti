/** A client secret update briefly removes the CLI entry. Pruning must never observe that gap. */
let tail: Promise<void> = Promise.resolve()
export async function withConfigWrite<T>(run: () => Promise<T>) {
  const result = tail.then(run)
  tail = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

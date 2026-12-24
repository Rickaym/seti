/**
 * A map whose entries expire, capped in size: expired entries go first, then the oldest. Reads
 * never return an expired entry.
 */
export class BoundedCache<V> {
  private readonly entries = new Map<string, { value: V; until: number }>()
  private readonly max: number
  private readonly now: () => number

  constructor(max: number, now: () => number) {
    this.max = max
    this.now = now
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key)
    if (entry === undefined) {
      return undefined
    }
    if (entry.until <= this.now()) {
      this.entries.delete(key)
      return undefined
    }
    return entry.value
  }

  set(key: string, value: V, ttlMs: number): void {
    this.entries.delete(key)
    this.entries.set(key, { value, until: this.now() + ttlMs })
    if (this.entries.size > this.max) {
      this.dropMatching((_key, until) => until <= this.now())
    }
    for (const oldest of [...this.entries.keys()].slice(0, Math.max(0, this.entries.size - this.max))) {
      this.entries.delete(oldest)
    }
  }

  /** Live values whose key starts with the prefix. */
  withPrefix(prefix: string): V[] {
    const now = this.now()
    return [...this.entries].flatMap(([key, entry]) =>
      key.startsWith(prefix) && entry.until > now ? [entry.value] : [],
    )
  }

  dropMatching(matches: (key: string, until: number) => boolean): void {
    for (const [key, entry] of [...this.entries]) {
      if (matches(key, entry.until)) {
        this.entries.delete(key)
      }
    }
  }

  get size(): number {
    return this.entries.size
  }
}

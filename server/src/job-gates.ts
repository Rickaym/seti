/** Runs at most `width` jobs at once, the rest in the order they came. */
export class Gate {
  private active = 0
  private readonly waiting: (() => void)[] = []
  private readonly width: number

  constructor(width: number) {
    this.width = width
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.active < this.width) {
      this.active += 1
    } else {
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve)
      })
    }
    try {
      return await job()
    } finally {
      const next = this.waiting.shift()
      if (next === undefined) {
        this.active -= 1
      } else {
        next()
      }
    }
  }
}

interface Waiting<I, O> {
  item: I
  resolve: (out: O) => void
  reject: (error: unknown) => void
}

/** Runs one batch at a time; items that come while a batch runs go in the next one together. */
export class Batcher<I, O> {
  private waiting: Waiting<I, O>[] = []
  private running = false
  private readonly work: (items: readonly I[]) => Promise<O[]>

  constructor(work: (items: readonly I[]) => Promise<O[]>) {
    this.work = work
  }

  async add(item: I): Promise<O> {
    const out = new Promise<O>((resolve, reject) => {
      this.waiting.push({ item, resolve, reject })
    })
    void this.pump()
    return out
  }

  private async pump(): Promise<void> {
    if (this.running) {
      return
    }
    this.running = true
    try {
      while (this.waiting.length > 0) {
        const batch = this.waiting
        this.waiting = []
        await this.work(batch.map(({ item }) => item)).then(
          (outs) => {
            batch.forEach(({ resolve, reject }, i) => {
              const out = outs[i]
              if (out === undefined) {
                reject(new Error('a batch answered fewer items than it took'))
              } else {
                resolve(out)
              }
            })
          },
          (error: unknown) => {
            for (const { reject } of batch) {
              reject(error)
            }
          },
        )
      }
    } finally {
      this.running = false
    }
  }
}

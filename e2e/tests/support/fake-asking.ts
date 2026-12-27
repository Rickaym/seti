import type { CanUseTool } from './fake-permission.js'

/** The call of a turn that waits on the user, which an interrupt takes back as Claude Code does. */
export class Asking {
  private current: AbortController | null = null
  private readonly canUseTool: CanUseTool | undefined

  constructor(canUseTool: CanUseTool | undefined) {
    this.canUseTool = canUseTool
  }

  /** Asks Seti about a call; one taken back throws, so its turn says nothing more. */
  readonly ask: CanUseTool = async (tool, input, options) => {
    const current = new AbortController()
    this.current = current
    try {
      const answer = await this.canUseTool?.(tool, input, { ...options, signal: current.signal })
      current.signal.throwIfAborted()
      return answer ?? null
    } finally {
      this.current = null
    }
  }

  /** Takes back the call that waits; false when none does. */
  takeBack(): boolean {
    this.current?.abort()
    return this.current !== null
  }
}

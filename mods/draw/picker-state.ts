/** What the picker asks for, and what runs with the agent the user picks. */
interface Asked {
  title: string
  then: (agent: string) => void
}

/** The agent picker's question while it shows; New drawing asks when no agent is on screen. */
export class PickerState {
  private asked: Asked | null = null
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly current = () => this.asked

  /** Asks which agent, under `title`, and runs `then` with the one picked. */
  ask(title: string, then: (agent: string) => void): void {
    this.set({ title, then })
  }

  close(): void {
    this.set(null)
  }

  /** The user picked `agent`: the picker closes and what waited runs. */
  pick(agent: string): void {
    const asked = this.asked
    this.set(null)
    asked?.then(agent)
  }

  private set(asked: Asked | null): void {
    this.asked = asked
    for (const listener of this.listeners) {
      listener()
    }
  }
}

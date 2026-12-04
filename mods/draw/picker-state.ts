/** Whether the picker shows; New drawing opens it when no agent is on screen. */
export class PickerState {
  private open = false
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly isOpen = () => this.open

  set(open: boolean): void {
    this.open = open
    for (const listener of this.listeners) {
      listener()
    }
  }
}

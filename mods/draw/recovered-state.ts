import type { ModFilePlace, UiModApi } from '@seti/mod-api'
import type { RecoveredDrawing } from './drawings.js'
import { folderPath } from './names.js'

/** How many names Save tries in an agent's folder before it gives up. */
const ATTEMPTS = 20

/** The drawings the 2.0.0 list kept, and whether their dialog shows. */
export class RecoveredState {
  private readonly api: UiModApi
  private drawings: readonly RecoveredDrawing[] = []
  private open = false
  private readonly listeners = new Set<() => void>()

  constructor(api: UiModApi) {
    this.api = api
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly list = () => this.drawings
  readonly isOpen = () => this.open

  setOpen(open: boolean): void {
    this.open = open
    this.changed()
  }

  async refresh(): Promise<void> {
    this.drawings = await this.api.request<RecoveredDrawing[]>('GET', '/recovered')
    this.changed()
  }

  /** Writes the drawing as a file in the agent's folder, then forgets it here; answers where. */
  async save(drawing: RecoveredDrawing, agent: string): Promise<ModFilePlace> {
    const { text } = await this.api.request<{ text: string }>('GET', `/recovered/${encodeURIComponent(drawing.id)}`)
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const place = await this.api.agents.createFile(agent, folderPath(drawing.name, attempt), text)
      if (place !== null) {
        await this.api.request('DELETE', `/recovered/${encodeURIComponent(drawing.id)}`)
        await this.refresh()
        return place
      }
    }
    throw new Error('Every name for this drawing is taken in that folder')
  }

  private changed(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

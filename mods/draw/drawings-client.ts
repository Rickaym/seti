import type { UiModApi } from '@seti/mod-api'
import type { DrawingCard, DrawingStart, OpenDrawing } from './drawings.js'

/** The user's drawings through the mod's routes, and what is on screen. */
export class DrawingsClient {
  private readonly api: UiModApi
  private cards: readonly DrawingCard[] | null = null
  private current: string | null = null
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

  /** The list as last fetched, null before the first fetch. */
  readonly list = () => this.cards

  /** The drawing on screen, or null for the list. */
  readonly shown = () => this.current

  show(id: string | null): void {
    this.current = id
    this.changed()
  }

  async refresh(): Promise<void> {
    this.cards = await this.api.request<DrawingCard[]>('GET', '/drawings')
    this.changed()
  }

  async create(start: DrawingStart = {}): Promise<DrawingCard> {
    const made = await this.api.request<DrawingCard>('POST', '/drawings', start)
    await this.refresh()
    return made
  }

  async open(id: string): Promise<OpenDrawing> {
    return this.api.request<OpenDrawing>('GET', `/drawings/${encodeURIComponent(id)}`)
  }

  /** Saves over `base`; answers the new hash, or null when another device saved since. */
  async save(id: string, text: string, base: string | null, preview: string | null): Promise<string | null> {
    const body = { text, base, preview }
    const { hash } = await this.api.request<{ hash: string | null }>('PUT', `/drawings/${encodeURIComponent(id)}`, body)
    void this.refresh()
    return hash
  }

  async rename(id: string, name: string): Promise<void> {
    await this.api.request('PATCH', `/drawings/${encodeURIComponent(id)}`, { name })
    await this.refresh()
  }

  async copy(id: string): Promise<void> {
    await this.api.request('POST', `/drawings/${encodeURIComponent(id)}/copy`)
    await this.refresh()
  }

  /** Deletes the drawing; answers what Undo puts back. */
  async remove(id: string): Promise<DrawingStart> {
    const [drawing, card] = [await this.open(id), this.cards?.find((entry) => entry.id === id)]
    await this.api.request('DELETE', `/drawings/${encodeURIComponent(id)}`)
    if (this.current === id) {
      this.current = null
    }
    await this.refresh()
    return { name: drawing.name, text: drawing.text, preview: card?.preview ?? null }
  }

  private changed(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

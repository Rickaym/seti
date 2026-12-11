import { clampFrame, firstFrame, frameOf, type Frame, type Viewport, type WindowSize } from './window-frame'

interface WindowState {
  open: boolean
  frame: Frame | null
}

function read(key: string): WindowState {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    const saved = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
    return { open: saved.open === true, frame: frameOf(saved.frame) }
  } catch {
    return { open: false, frame: null }
  }
}

const viewport = (): Viewport => ({ width: window.innerWidth, height: window.innerHeight })

/** The right edge of the Calm sidebar, whose tools and status a new window must leave in view. */
function calmSidebarEdge(): number | undefined {
  if (document.documentElement.dataset.layout !== 'calm') {
    return undefined
  }
  return document.querySelector('[data-frame="calm"] aside[aria-label="Sidebar"]')?.getBoundingClientRect().right
}

/** Whether this device shows a floating window and where; each device keeps its own, by key. */
export class WindowPlace {
  private state: WindowState
  private readonly listeners = new Set<() => void>()
  private readonly key: string
  private readonly size: WindowSize | undefined

  constructor(key: string, size?: WindowSize) {
    this.key = key
    this.size = size
    this.state = read(key)
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly isOpen = () => this.state.open

  /** Where the window sits now, fitted into the viewport as it is. */
  frame(): Frame {
    const view = viewport()
    return clampFrame(this.state.frame ?? firstFrame(view, this.size, calmSidebarEdge()), view)
  }

  setOpen(open: boolean): void {
    this.save({ ...this.state, open })
  }

  setFrame(frame: Frame): void {
    this.save({ ...this.state, frame: clampFrame(frame, viewport()) })
  }

  private save(next: WindowState): void {
    this.state = next
    try {
      localStorage.setItem(this.key, JSON.stringify(next))
    } catch {
      // Without storage the window keeps its place for this page only.
    }
    for (const listener of this.listeners) {
      listener()
    }
  }
}

/** The kit's way to make a place, so a mod never constructs one itself. */
export const kitWindowPlace = (key: string, size?: WindowSize): WindowPlace => new WindowPlace(key, size)

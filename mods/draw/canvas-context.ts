import { createContext, useContext } from 'react'
import type { Scene } from './scene.js'

/** What the canvas shows now, and how to save it before it leaves. */
export interface Drawn {
  scene: () => Scene
  flush: () => Promise<void>
}

/** What the bar above the canvas works on: the drawing, and whether it fills the screen. */
export interface CanvasState {
  drawn: Drawn
  full: boolean
  setFull: (full: boolean) => void
}

export const CanvasContext = createContext<CanvasState | null>(null)

/** The canvas the bar sits over; only inside the bar a DrawingCanvas draws. */
export function useCanvas(): CanvasState {
  const state = useContext(CanvasContext)
  if (state === null) {
    throw new Error('The drawing bar is drawn only above a canvas')
  }
  return state
}

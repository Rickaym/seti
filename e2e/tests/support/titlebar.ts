/** The strip beside the window buttons that an installed app with Window Controls Overlay gets. */
export interface Strip {
  visible: boolean
  x: number
  y: number
  width: number
  height: number
}

/** Headless Chromium has the overlay object but never shows it, so its answers come from here. */
export function stubOverlay(initial: Strip): void {
  const overlay = Reflect.get(navigator, 'windowControlsOverlay') as EventTarget
  let strip = initial
  Object.defineProperty(overlay, 'visible', { get: () => strip.visible })
  Object.defineProperty(overlay, 'getTitlebarAreaRect', {
    value: () => new DOMRect(strip.x, strip.y, strip.width, strip.height),
  })
  Reflect.set(window, 'setTitlebarStrip', (next: Strip) => {
    strip = next
    overlay.dispatchEvent(new Event('geometrychange'))
  })
}

/** Windows' overlay at a width: the browser's own controls take the last 290 px of the top. */
export const windowsStrip = (viewport: number): Strip => ({
  visible: true,
  x: 0,
  y: 0,
  width: viewport - 290,
  height: 33,
})

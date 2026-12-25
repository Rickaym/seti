import type { Locator, Page } from '@playwright/test'

declare global {
  interface Window {
    /** How many height glides the page started, counted by the probe below. */
    setiFoldGlides?: number
  }
}

/** Counts every height glide the page starts, so a test can tell a fold moved and did not jump. */
function countGlides(): void {
  const { animate } = Element.prototype as {
    animate: (this: Element, ...args: Parameters<Element['animate']>) => Animation
  }
  window.setiFoldGlides = 0
  Element.prototype.animate = function (this: Element, keyframes, options) {
    const frames: unknown[] = Array.isArray(keyframes) ? keyframes : []
    if (frames.some((frame) => typeof frame === 'object' && frame !== null && 'height' in frame)) {
      window.setiFoldGlides = (window.setiFoldGlides ?? 0) + 1
    }
    return animate.call(this, keyframes, options)
  }
}

/** Installs the glide counter before the page's own scripts run. */
export async function probeGlides(page: Page): Promise<void> {
  await page.addInitScript(countGlides)
}

/** How many height glides the page has started so far. */
export const glides = async (page: Page) => page.evaluate(() => window.setiFoldGlides ?? 0)

/** The chevron's turn time in seconds, as the browser computes it; none when it turns at once. */
export const turnSeconds = async (chevron: Locator) =>
  chevron.evaluate((el) => {
    const style = getComputedStyle(el)
    return style.transitionProperty === 'none' ? 0 : Number.parseFloat(style.transitionDuration)
  })

/** Waits until every fold glide and fade has ended, so measured rows stand where they stay. */
export async function foldsSettled(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((motion) => motion.playState !== 'running' || motion.effect?.getTiming().iterations === Infinity),
  )
}

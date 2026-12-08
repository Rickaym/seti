import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** The newest Hint, past one still fading after the pointer left its control. */
export const openHint = (page: Page): Locator => page.getByRole('tooltip').last()

/** The open Hint's text, lines kept. */
export async function hintText(page: Page): Promise<string> {
  const tip = openHint(page)
  await expect(tip).toBeVisible()
  return (await tip.textContent()) ?? ''
}

/** Hovers a control on a desktop and checks the Hint it shows. */
export async function expectHint(page: Page, target: Locator, text: string | RegExp): Promise<void> {
  await expect(async () => {
    await page.mouse.move(0, 0)
    await target.hover()
    await expect(openHint(page)).toHaveText(text, { timeout: 2000 })
  }, 'a control re-rendered under the pointer is hovered again').toPass()
}

/** Rests a finger on a control until its Hint opens, then lifts it. */
export async function holdDown(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox()
  if (box === null) {
    throw new Error('the control to hold is not on screen')
  }
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await expect(openHint(page)).toBeVisible()
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

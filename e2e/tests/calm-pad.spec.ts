import type { Page } from '@playwright/test'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { sidebarButton, startLayout } from './support/frame.js'
import { clearPad, expectSaved, pad } from './support/text-pad.js'

test.afterEach(async ({ request }) => {
  await clearPad(request)
})

const padWindow = (page: Page) => page.getByRole('region', { name: 'Pad', exact: true })

test('with the Calm layout off the pad window stays square under its 32 px header', async ({ page }) => {
  await page.goto('/')
  await sidebarButton(page, 'Pad', { exact: true }).click()
  await expect(pad(padWindow(page))).toBeEditable()
  await expect(padWindow(page)).toHaveCSS('border-top-left-radius', '0px')
  const close = await padWindow(page).getByRole('button', { name: 'Close pad' }).boundingBox()
  expect(close?.height).toBe(32)
})

test('in the Calm layout Pad opens from the row of tools as a rounded window that moves and saves', async ({
  page,
  request,
}) => {
  await startLayout(page.context(), 'calm')
  await page.goto('/#home')
  const toggle = sidebarButton(page, 'Pad', { exact: true })
  await toggle.click()
  const open = padWindow(page)
  await expect(pad(open)).toBeEditable()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(toggle).toHaveCSS('background-color', await tokenColour(page, '--accent'))
  await expect(toggle.locator('[data-current-mark]')).toBeVisible()
  await expect(open).toHaveCSS('border-top-left-radius', '14px')
  await expect(open.getByRole('tab', { selected: true })).toHaveCSS('border-top-left-radius', /px/)
  await expect(pad(open)).toHaveCSS('font-family', /JetBrains Mono/)

  const before = await open.boundingBox()
  const handle = open.getByRole('button', { name: 'Move pad' })
  const grip = await handle.boundingBox()
  if (before === null || grip === null) {
    throw new Error('The pad window has no box')
  }
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + 200, grip.y + 40, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await open.boundingBox())?.x).toBeGreaterThan(before.x + 100)

  await pad(open).fill('calm release notes')
  await expectSaved(request, 'calm release notes')
  await open.getByRole('button', { name: 'Close pad' }).click()
  await expect(open).toHaveCount(0)
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
})

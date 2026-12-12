import type { Locator, Page } from '@playwright/test'
import { startCalm } from './support/calm-layout.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { settled } from './support/reach-check.js'
import { seedAgent } from './support/share-target.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const radius = async (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)

async function askToArchive(page: Page, title: string): Promise<Locator> {
  await page.goto(`/#agents/${await seedAgent(title)}`)
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).first().tap()
  await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).tap()
  const dialog = page.getByRole('dialog', { name: 'Archive agent' })
  await expect(dialog).toBeVisible()
  await settled(page)
  return dialog
}

test('a Calm confirm rises from the bottom edge as a sheet with thumb-sized answers', async ({ page }) => {
  await startCalm(page)
  const dialog = await askToArchive(page, unique('Calm phone archive'))
  const box = await dialog.boundingBox()
  const height = page.viewportSize()?.height ?? 0
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(height)
  expect(await radius(dialog)).toBe('22px')
  const archive = dialog.getByRole('button', { name: 'Archive', exact: true })
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  await expectTouchTarget(archive)
  await expectTouchTarget(cancel)
  await expectFitsPhone(page, 'the Calm confirm sheet')
  await cancel.tap()
  await expect(dialog).toHaveCount(0)
})

test('the Calm palette floats as a rounded card under the sky strip on a phone', async ({ page }) => {
  await startCalm(page)
  await page.goto('/#home')
  await page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'More', exact: true }).tap()
  await page.getByRole('region', { name: 'More' }).getByRole('button', { name: 'Search' }).first().tap()
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await expect(palette).toBeVisible()
  await settled(page)
  const box = await palette.boundingBox()
  expect(box?.x ?? 0).toBeGreaterThan(0)
  expect(box?.y ?? 0).toBeGreaterThan(0)
  expect(await radius(palette)).toBe('18px')
  await expectTouchTarget(palette.getByRole('option').first())
  await expectTouchTarget(palette.getByRole('button', { name: 'Close' }), 'close', 'both')
  await palette.getByRole('button', { name: 'Close' }).tap()
  await expect(palette).toHaveCount(0)
})

test('with the Calm layout off a phone keeps the centred square confirm', async ({ page }) => {
  const dialog = await askToArchive(page, unique('Classic phone archive'))
  const box = await dialog.boundingBox()
  const height = page.viewportSize()?.height ?? 0
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThan(height - 8)
  expect(await radius(dialog)).toBe('0px')
})

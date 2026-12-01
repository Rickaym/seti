import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { expectDashboardCode, expectRenderedDashboard, FOLLOW_LINE, seedDashboard } from './support/render-dialog.js'
import { expectThinBars, LONG_NAME, seedLongDashboard } from './support/share-bar.js'
import { seedShareAgent, setSharing, shareByApi, stranger } from './support/shares.js'
import { filesPanel, openViewerFile } from './support/viewer-files.js'

test.beforeEach(async ({ request }) => {
  await setSharing(request, true)
})

test.afterEach(async ({ request }) => {
  expect((await request.post('/api/shares/revoke-all', { data: {} })).ok()).toBe(true)
  await setSharing(request, false)
})

async function openShareDialog(page: Page, file: string) {
  await openViewerFile(page, file)
  await filesPanel(page).getByTestId('viewer-header').getByRole('button', { name: 'Share' }).click()
  return page.getByRole('dialog', { name: `Share ${file}` })
}

test('an HTML file always renders as its page, with no Render switch, and its code a link away', async ({
  page,
  browser,
}) => {
  const { id, dir } = await seedShareAgent()
  seedDashboard(dir)
  await page.goto(`/#agents/${id}`)
  await page.getByRole('button', { name: 'Files', exact: true }).click()

  const dialog = await openShareDialog(page, 'dashboard.html')
  await expect(dialog.getByRole('switch', { name: /Render/ })).toHaveCount(0)
  await expect(dialog.getByRole('switch', { name: /Follow file/ })).toBeChecked()
  await expect(dialog.getByText(FOLLOW_LINE)).toBeVisible()
  await dialog.screenshot({ path: test.info().outputPath('render-dialog.png') })
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const link = dialog.getByRole('textbox', { name: 'Share link' })
  await expect(link).toHaveValue(/\/share\/[A-Za-z0-9_-]{43}$/)
  await expect(dialog.getByRole('switch', { name: /Render/ })).toHaveCount(0)
  await dialog.screenshot({ path: test.info().outputPath('render-dialog-link.png') })
  const url = await link.inputValue()

  const viewer = await stranger(browser)
  try {
    await viewer.page.goto(url)
    await expectRenderedDashboard(viewer.page)
    await viewer.page.screenshot({ path: test.info().outputPath('render-page.png') })
    await viewer.page.getByRole('link', { name: 'View code', exact: true }).click()
    await expect(viewer.page).toHaveURL(`${url}/code`)
    await expectDashboardCode(viewer.page)
  } finally {
    await viewer.close()
  }
})

test('a rendered share and its code view keep one thin bar with icon actions, light and dark', async ({
  request,
  browser,
}) => {
  const { id, dir } = await seedShareAgent()
  seedLongDashboard(dir)
  const url = await shareByApi(request, id, LONG_NAME)
  const viewer = await stranger(browser)
  try {
    await expectThinBars(viewer.page, url, 'desktop', false)
  } finally {
    await viewer.close()
  }
})

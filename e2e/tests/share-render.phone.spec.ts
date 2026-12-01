import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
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

test('a phone shares an HTML file, which renders as its page and fits the phone', async ({
  page,
  browser,
  viewport,
}) => {
  const { id, dir } = await seedShareAgent()
  seedDashboard(dir)
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name: 'Files' }).tap()
  await openViewerFile(page, 'dashboard.html')
  await filesPanel(page).getByTestId('viewer-header').getByRole('button', { name: 'Share' }).tap()
  const dialog = page.getByRole('dialog', { name: 'Share dashboard.html' })

  await expect(dialog.getByRole('switch', { name: /Render/ })).toHaveCount(0)
  await expect(dialog.getByRole('switch', { name: /Follow file/ })).toBeChecked()
  await expectTouchTarget(dialog.locator('label').filter({ hasText: FOLLOW_LINE }))
  await expectFitsPhone(page, 'the share dialog with Follow file')
  await page.screenshot({ path: test.info().outputPath('render-dialog-phone.png') })
  await dialog.getByRole('button', { name: 'Create link' }).tap()
  const link = dialog.getByRole('textbox', { name: 'Share link' })
  await expect(link).toHaveValue(/\/share\/[A-Za-z0-9_-]{43}$/)
  const url = await link.inputValue()

  const viewer = await stranger(browser, viewport ?? { width: 390, height: 844 })
  try {
    await viewer.page.goto(url)
    await expectRenderedDashboard(viewer.page)
    const overflow = await viewer.page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    await viewer.page.screenshot({ path: test.info().outputPath('render-page-phone.png') })
    await viewer.page.getByRole('link', { name: 'View code', exact: true }).tap()
    await expectDashboardCode(viewer.page)
  } finally {
    await viewer.close()
  }
})

test('a phone sees a rendered share and its code view under one thin bar, light and dark', async ({
  request,
  browser,
  viewport,
}, info) => {
  const { id, dir } = await seedShareAgent()
  seedLongDashboard(dir)
  const url = await shareByApi(request, id, LONG_NAME)
  const viewer = await stranger(browser, viewport ?? { width: 390, height: 844 })
  try {
    await expectThinBars(viewer.page, url, info.project.name, true)
    await expectFitsPhone(viewer.page, 'the code view under its bar')
  } finally {
    await viewer.close()
  }
})

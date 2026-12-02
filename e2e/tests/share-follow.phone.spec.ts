import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { showNotices } from './support/request-notices.js'
import {
  CHANGE_MS,
  editStatus,
  expectLinkShows,
  FAKE_TOKEN,
  heldNotice,
  seedFollowAgent,
} from './support/share-follow.js'
import { setSharing, shareByApi, stranger } from './support/shares.js'
import { filesPanel, openViewerFile } from './support/viewer-files.js'

test.use({ failureToasts: true })

test.beforeEach(async ({ request }) => {
  await setSharing(request, true)
})

test.afterEach(async ({ request }) => {
  expect((await request.post('/api/shares/revoke-all', { data: {} })).ok()).toBe(true)
  await setSharing(request, false)
})

test('a phone shares a file that then changes, and the link shows the change', async ({ page, browser, viewport }) => {
  const { id, dir } = await seedFollowAgent()
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name: 'Files' }).tap()
  await openViewerFile(page, 'status.md')
  await filesPanel(page).getByTestId('viewer-header').getByRole('button', { name: 'Share' }).tap()
  const dialog = page.getByRole('dialog', { name: 'Share status.md' })
  const follow = dialog.getByRole('switch', { name: /Follow file/ })
  await expect(follow).toBeChecked()
  await expectTouchTarget(dialog.locator('label').filter({ hasText: 'Follow file' }))
  await dialog.getByRole('button', { name: 'Create link' }).tap()
  const url = await dialog.getByRole('textbox', { name: 'Share link' }).inputValue()
  await expect(dialog.getByTestId('share-follow-state')).toContainText('Follows the file')
  await expectFitsPhone(page, 'the share dialog with Follow file')
  await page.screenshot({ path: test.info().outputPath('follow-dialog-phone.png') })

  const viewer = await stranger(browser, viewport ?? { width: 390, height: 844 })
  try {
    editStatus(dir, 'Deploy finished at noon.')
    await expectLinkShows(viewer.page, url, 'Deploy finished at noon.')
  } finally {
    await viewer.close()
  }
})

test('a phone sees a held change, opens it and publishes it', async ({ page, request, browser, viewport }) => {
  const { id, dir, title } = await seedFollowAgent()
  const url = await shareByApi(request, id, 'status.md')
  await page.goto('/#settings')
  editStatus(dir, `Deploy key ${FAKE_TOKEN}`)
  await expect(page.locator('[data-notice-bar]')).toContainText(title, { timeout: CHANGE_MS })
  await showNotices(page)
  const card = heldNotice(page, title)
  await expect(card).toContainText('status.md changed and was not published', { timeout: CHANGE_MS })
  await card.getByRole('button', { name: `Open: ${title}` }).tap()
  await expect(page).toHaveURL(/#settings\/sharing$/)
  const held = page.getByTestId('share-row').filter({ hasText: 'docs/status.md' }).getByTestId('share-held')
  const publish = held.getByRole('button', { name: 'Publish this version' })
  await expect(publish).toBeVisible()
  await expectTouchTarget(publish)
  await expectFitsPhone(page, 'Settings, Sharing with a held change')
  await page.screenshot({ path: test.info().outputPath('held-sharing-phone.png') })
  await publish.tap()
  await expect(held).toHaveCount(0)
  const viewer = await stranger(browser, viewport ?? { width: 390, height: 844 })
  try {
    await expectLinkShows(viewer.page, url, FAKE_TOKEN)
  } finally {
    await viewer.close()
  }
})

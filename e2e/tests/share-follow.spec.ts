import { expect, test } from './support/fixtures.js'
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

test('a shared file that changes shows its new version on the next load of the link', async ({ page, browser }) => {
  const { id, dir } = await seedFollowAgent()
  await page.goto(`/#agents/${id}`)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await openViewerFile(page, 'status.md')
  await filesPanel(page).getByTestId('viewer-header').getByRole('button', { name: 'Share' }).click()
  const dialog = page.getByRole('dialog', { name: 'Share status.md' })
  await expect(dialog.getByRole('switch', { name: /Follow file/ })).toBeChecked()
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const url = await dialog.getByRole('textbox', { name: 'Share link' }).inputValue()
  await expect(dialog.getByTestId('share-follow-state')).toContainText('Follows the file, last change')
  await dialog.screenshot({ path: test.info().outputPath('follow-dialog.png') })

  const viewer = await stranger(browser)
  try {
    await viewer.page.goto(url)
    await expect(viewer.page.getByText('All systems normal.')).toBeVisible()
    editStatus(dir, 'Deploy finished at noon.')
    await expectLinkShows(viewer.page, url, 'Deploy finished at noon.')
    await viewer.page.screenshot({ path: test.info().outputPath('follow-page.png') })
  } finally {
    await viewer.close()
  }
})

test('a change with a secret is held, noticed, and published only by the user', async ({ page, request, browser }) => {
  const { id, dir, title } = await seedFollowAgent()
  const url = await shareByApi(request, id, 'status.md')
  await page.goto('/#settings')
  const viewer = await stranger(browser)
  try {
    editStatus(dir, `Deploy key ${FAKE_TOKEN}`)
    const card = heldNotice(page, title)
    await expect(card).toContainText('status.md changed and was not published', { timeout: CHANGE_MS })
    await page.screenshot({ path: test.info().outputPath('held-notice.png') })
    await viewer.page.goto(url)
    await expect(viewer.page.getByText('All systems normal.')).toBeVisible()

    await card.getByRole('button', { name: `Open: ${title}` }).click()
    await expect(page).toHaveURL(/#settings\/sharing$/)
    const row = page.getByTestId('share-row').filter({ hasText: 'docs/status.md' })
    const held = row.getByTestId('share-held')
    await expect(held).toContainText('it looks like it holds secrets on line 3')
    await page.screenshot({ path: test.info().outputPath('held-sharing.png') })
    await held.getByRole('button', { name: 'Publish this version' }).click()
    await expect(held).toHaveCount(0)
    await expectLinkShows(viewer.page, url, FAKE_TOKEN)
  } finally {
    await viewer.close()
  }
})

import { expect, test } from './support/fixtures.js'
import { statusBar, statusItem } from './support/frame.js'
import { expectHint } from './support/hint.js'
import {
  CAUGHT_CRASH,
  contextHeading,
  loseContextChunk,
  openContextFromAgents,
  RAW_MESSAGE,
  reportPreloadError,
} from './support/stale-build.js'

test.use({ allowedConsoleErrors: [CAUGHT_CRASH], allowedHttpStatuses: [404] })

test('a panel whose file a deploy replaced reloads the page once and then shows', async ({ page }) => {
  const build = await loseContextChunk(page, 1)
  await openContextFromAgents(page)

  await expect(contextHeading(page)).toBeVisible()
  expect(build.loads()).toBe(2)
  expect(build.asked()).toBe(2)
  await expect(page).toHaveURL(/#context$/)
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
})

test('a panel that still fails after the reload offers Reload instead of the raw error', async ({ page }) => {
  const build = await loseContextChunk(page, Number.POSITIVE_INFINITY)
  await openContextFromAgents(page)

  const alert = page.getByRole('main').getByRole('alert')
  await expect(alert).toContainText('Context could not be shown.')
  await expect(alert).toContainText('usually because Seti was updated')
  await expect(alert.getByText(RAW_MESSAGE)).toBeHidden()
  expect(build.loads()).toBe(2)
  await expect(statusBar(page)).toBeVisible()

  build.serve()
  const reload = alert.getByRole('button', { name: 'Reload', exact: true })
  await expectHint(page, reload, /current version of Seti/)
  await reload.click()
  await expect(contextHeading(page)).toBeVisible()
  expect(build.loads()).toBe(3)
  await expect(page).toHaveURL(/#context$/)
})

test('unsaved changes keep the page and Update shows in the status bar', async ({ page }) => {
  let loads = 0
  page.on('load', () => {
    loads += 1
  })
  await page.goto('/#settings/general')
  const name = page.getByRole('textbox', { name: 'Your name' })
  await name.fill('Unsaved name')
  await reportPreloadError(page)

  await expect(statusItem(page, 'Update', { exact: true })).toBeVisible()
  await expect(name).toHaveValue('Unsaved name')
  expect(loads).toBe(1)
})

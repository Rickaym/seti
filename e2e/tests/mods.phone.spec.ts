import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { menu, menuButton, settingsPageButton } from './support/frame.js'
import { resetSampleMod, sampleToggle, setModEnabled } from './support/mods.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { filesPanel, openViewerFile, seedViewerAgent } from './support/viewer-files.js'

/** The Sample mod's section among the tools atop More. */
const sampleTile = (page: Page) =>
  menu(page).getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Sample', exact: true })

test.afterEach(async ({ request }) => {
  await resetSampleMod(request)
})

test('the phone lists mods, turns one on, opens its section and settings, and turns it off', async ({ page }) => {
  await page.goto('/#settings')
  const main = page.getByRole('main')
  await settingsPageButton(page, 'Mods').click()
  await expect(main.getByRole('heading', { name: 'Mods', level: 2 })).toBeVisible()
  await expectFitsPhone(page, 'mods settings')

  await sampleToggle(page).scrollIntoViewIfNeeded()
  await sampleToggle(page).click()
  await expect(sampleToggle(page)).toHaveAttribute('aria-pressed', 'true')
  await main.getByRole('button', { name: 'Open Sample' }).click()
  await expect(main.getByRole('heading', { name: 'Sample', level: 2 })).toBeVisible()
  await main.getByRole('tab', { name: 'Settings' }).click()
  await expect(main.getByRole('textbox', { name: 'Greeting' })).toHaveValue('Hello')
  await expectFitsPhone(page, "a mod's settings tab")
  await main.getByRole('tab', { name: 'Permissions' }).click()
  await expect(main.getByRole('list', { name: 'What Sample may do' })).toContainText(
    'Reads through your own sign-in to google-calendar',
  )
  await expect(main.getByRole('list', { name: 'What Sample may do' })).toContainText(
    'only GET https://api.tunes.test/v1/now with types',
  )
  await expectFitsPhone(page, "a mod's permissions tab")

  await page.goto('/#home')
  await menuButton(page).click()
  await sampleTile(page).click()
  await expect(main.getByText('Hello')).toBeVisible()
  await expectFitsPhone(page, 'a mod section')

  await page.goto('/#settings/mods')
  await sampleToggle(page).click()
  await expect(sampleToggle(page)).toHaveAttribute('aria-pressed', 'false')
  await page.goto('/#home')
  await menuButton(page).click()
  await expect(sampleTile(page)).toHaveCount(0)
})

test("the phone shows a mod's file viewer, and offers to turn the mod on while it is off", async ({
  page,
  request,
}) => {
  const { id, dir } = await seedViewerAgent(10)
  fs.writeFileSync(path.join(dir, 'docs', 'plan.samplenote'), 'ship it\n')
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name: 'Files' }).tap()
  await openViewerFile(page, 'plan.samplenote')
  const panel = filesPanel(page)
  await expect(panel.getByText('ship it', { exact: true })).toBeVisible()
  const note = panel.getByRole('note').filter({ hasText: 'Sample shows these files.' })
  await expect(note).toBeVisible()
  await expectFitsPhone(page, 'a file a mod that is off would show')

  await note.getByRole('button', { name: 'Turn on' }).tap()
  await page.getByRole('dialog', { name: 'Confirm' }).getByRole('button', { name: 'Turn on' }).tap()
  await expect(panel.getByText('Sample notes: plan.samplenote')).toBeVisible()
  await expect(panel.getByText('SHIP IT', { exact: true })).toBeVisible()
  await expectFitsPhone(page, "a mod's file viewer")
  await setModEnabled(request, 'sample', false)
})

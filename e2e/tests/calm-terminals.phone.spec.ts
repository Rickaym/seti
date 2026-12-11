import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { menuButton, menuItem, startLayout } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { run, screenOf, stopAllTerminals, terminalIn } from './support/terminal.js'

const main = (page: Page) => page.getByRole('main')

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

test('with the Calm layout off the phone menu still opens a terminal alone', async ({ page }) => {
  await page.goto('/#home')
  await menuButton(page).tap()
  await menuItem(page, 'Terminal').tap()
  const terminal = terminalIn(page)
  await expect(terminal.getByRole('button', { name: 'Back to agents' })).toBeVisible()
  await expect(terminal.getByRole('toolbar', { name: 'Terminal keys' })).toBeVisible()
})

test('on a phone More opens the Calm Terminals page, a row opens its terminal with the keys', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await page.goto('/#home')
  await menuButton(page).tap()
  await menuItem(page, 'Terminals', { exact: true }).tap()
  await expect(main(page).getByRole('heading', { name: 'Terminals', level: 1 })).toBeVisible()
  const add = main(page).getByRole('button', { name: 'New terminal' })
  await expectTouchTarget(add)
  await add.tap()
  const terminal = terminalIn(page)
  await run(terminal, 'echo calm-phone')
  await expect(screenOf(terminal)).toContainText('calm-phone')
  await expect(terminal.getByText('Home folder')).toBeVisible()
  await expect(terminal.getByRole('toolbar', { name: 'Terminal keys' })).toBeVisible()
  await expectTouchTarget(terminal.getByRole('button', { name: 'Find in terminal output' }))
  await expectTouchTarget(terminal.getByRole('button', { name: 'Back to terminals' }))
  await terminal.getByRole('button', { name: 'Back to terminals' }).tap()
  const row = main(page)
    .getByRole('list', { name: 'Terminals' })
    .getByRole('button', { name: /^Open / })
  await expectTouchTarget(row)
  await expectFitsPhone(page, 'the Calm Terminals page')
  await row.tap()
  await expect(screenOf(terminalIn(page))).toContainText('calm-phone')
  await terminalIn(page).getByRole('button', { name: 'Close terminal' }).tap()
  await expect(main(page)).toContainText('No terminals are open.')
})

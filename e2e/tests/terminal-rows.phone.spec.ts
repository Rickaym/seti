import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { menu, menuButton } from './support/frame.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectRowsThrough } from './support/terminal-rows.js'
import { openHomeTerminal, stopAllTerminals, terminalIn } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

const homeTerminal = (page: Page) => page.getByRole('dialog', { name: 'Home terminal' })

test("an agent's Terminal tab gives the shell every row it shows, with the prompt above the keys", async ({ page }) => {
  await expectRowsThrough(page, {
    open: async () => {
      await openHomeTerminal(page)
      return terminalIn(page)
    },
    hide: async (scope) => {
      await scope.getByRole('button', { name: 'Back to the chat' }).tap()
      await expect(scope).toHaveCount(0)
    },
    keyboard: true,
    slowFont: false,
  })
})

test("More's Terminal tile gives the shell every row it shows, with the prompt above the keys", async ({ page }) => {
  await expectRowsThrough(page, {
    start: '/#requests',
    open: async () => {
      await menuButton(page).tap()
      await menu(page).getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Terminal' }).tap()
      await expect(homeTerminal(page)).toBeVisible()
      return homeTerminal(page)
    },
    hide: async (scope) => {
      await scope.getByRole('button', { name: 'Close', exact: true }).tap()
      await expect(scope).toHaveCount(0)
    },
    keyboard: true,
    slowFont: false,
  })
})

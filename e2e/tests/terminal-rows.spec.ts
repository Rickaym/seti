import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectRowsThrough } from './support/terminal-rows.js'
import { openHomeTerminal, stopAllTerminals, terminalIn } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

test("an agent's Terminal tab gives the shell every row it shows", async ({ page }) => {
  await expectRowsThrough(page, {
    open: async () => {
      await openHomeTerminal(page)
      return terminalIn(page)
    },
    hide: async (scope) => {
      await page.keyboard.press('Control+Backquote')
      await expect(scope).toHaveCount(0)
    },
    keyboard: false,
    slowFont: true,
  })
})

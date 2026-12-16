import { test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { failedFontFallsBack, terminalTakesAFont } from './support/terminal-fonts.js'
import { stopAllTerminals } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

test('a chosen terminal font applies at once, outlasts a reload and downloads alone', async ({ page }) => {
  await terminalTakesAFont(page)
})

test.describe('a blocked font file', () => {
  test.use({ allowedConsoleErrors: [/Failed to load resource: net::ERR_FAILED/] })

  test('a terminal font that fails to download gives way to the default and says so', async ({ page }) => {
    await failedFontFallsBack(page)
  })
})

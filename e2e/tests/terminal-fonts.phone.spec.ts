import { test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { terminalTakesAFont } from './support/terminal-fonts.js'
import { stopAllTerminals } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

test('on a phone, a chosen terminal font applies at once, outlasts a reload and downloads alone', async ({ page }) => {
  await terminalTakesAFont(page)
})

import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  floodPastScrollback,
  mouseTracking,
  stopAllTerminals,
  terminalIn,
  openHomeTerminal,
} from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await stopAllTerminals(request)
})

test('on a phone, a program keeps the mouse after a reload replays its terminal', async ({ page, request }) => {
  test.slow()
  await stopAllTerminals(request)
  await page.goto('/#agents')
  await openHomeTerminal(page, { fresh: true })
  const terminal = terminalIn(page)
  await floodPastScrollback(terminal)
  await expect(mouseTracking(terminal)).toHaveCount(1)

  await page.reload()
  await openHomeTerminal(page)
  await expect(terminal.getByText('Connecting...')).toHaveCount(0)
  await expect(mouseTracking(terminal), 'mouse tracking is on again after a reload').toHaveCount(1)
})

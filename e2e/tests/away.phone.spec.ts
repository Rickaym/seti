import { AWAY_WORDS, askWhileAway, awayState, awayTool, clearAway, transcriptText } from './support/away.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'away.phone' })

test.afterEach(async ({ request }) => {
  await clearAway(request)
})

test('Away is one tap on a phone, answers requests and leaves them in Requests, one line each', async ({
  page,
  request,
}) => {
  await page.goto('/#agents')
  const tile = await awayTool(page)
  await expectTouchTarget(tile, 'Away tile', 'both')
  await expect(tile).toHaveAttribute('aria-pressed', 'false')
  await tile.tap()
  await expect(tile).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await awayState(request)).toMatchObject({ on: true, mode: 'hold', until: null })

  const { deploy, ask, change } = await askWhileAway(request)
  expect(await transcriptText(request, deploy.id)).toContain(`Did not deploy: ${AWAY_WORDS}`)
  expect(await transcriptText(request, ask.id)).toContain(AWAY_WORDS)

  await page.goto('/#settings/notifications')
  await expect(page.getByRole('main').getByText('On until you turn it off.')).toBeVisible()
  await expectFitsPhone(page, 'notifications settings with Away on')

  await page.goto('/#agents')
  await (await awayTool(page)).tap()
  await expect(page).toHaveURL(/#requests$/)
  expect((await awayState(request)).on).toBe(false)
  const missed = page.getByRole('main').getByRole('region', { name: 'Missed' })
  const deployRow = missed.getByRole('button', { name: /^Denied while you were away: Bash: make deploy/ })
  await expect(deployRow).toBeVisible()
  await expect(missed.getByRole('listitem')).toHaveCount(2)
  expect((await deployRow.boundingBox())?.height ?? 99).toBeLessThanOrEqual(48)
  await expectFitsPhone(page, 'the Missed section')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('phone-missed.png') })

  await deployRow.tap()
  await page.screenshot({ path: test.info().outputPath('phone-missed-open.png') })
  await missed.getByRole('button', { name: 'Retry', exact: true }).tap()
  await expect
    .poll(async () => transcriptText(request, deploy.id))
    .toContain('You may ask again for: Bash: make deploy')
  await missed.getByRole('button', { name: 'Acknowledge all' }).tap()
  await expect(missed).toHaveCount(0)
  for (const task of [deploy, ask, change]) {
    await expect.poll(async () => transcriptText(request, task.id)).toContain('The user is back')
  }
})

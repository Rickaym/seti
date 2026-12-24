import { awayItem, awayState, awayTool, clearAway, started, transcriptText } from './support/away.js'
import { COMMAND_PROMPT, PERMISSION_PROMPT } from './support/fake-permission.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'away-modes.phone' })

test.afterEach(async ({ request }) => {
  await clearAway(request)
})

test('on a phone, Flow is picked as Away turns on, and Missed shows every call it allowed', async ({
  page,
  request,
}) => {
  await page.goto('/#agents')
  await (await awayItem(page, false)).tap()
  const pick = page.getByRole('dialog')
  await pick.getByRole('radio', { name: 'Flow' }).tap()
  await expect(pick.getByRole('radio', { name: 'Flow' })).toHaveAttribute('aria-checked', 'true')
  await expect(
    pick.getByText(
      'Allows every request once while you are away, except lasting access changes. Deny rules still apply.',
    ),
  ).toBeVisible()
  await expectFitsPhone(page, 'the Away mode picker')
  await page.screenshot({ path: test.info().outputPath('phone-flow-pick.png') })
  await pick.getByRole('button', { name: 'Turn on' }).tap()
  await expect.poll(async () => (await awayState(request)).mode).toBe('flow')
  const on = await awayTool(page)
  await expect(on).toHaveAttribute('aria-pressed', 'true')

  const reads = await started(request, 'Flow read', `${COMMAND_PROMPT} git log --oneline`)
  const deploys = await started(request, 'Flow deploy', `Please ${PERMISSION_PROMPT}`)
  await expect.poll(async () => transcriptText(request, reads.id)).toContain('Deployed.')
  await expect.poll(async () => transcriptText(request, deploys.id)).toContain('Deployed.')

  await on.tap()
  const missed = page.getByRole('main').getByRole('region', { name: 'Missed' })
  await expect(missed.getByRole('button', { name: /^Allowed once while you were away: Bash: git log/ })).toBeVisible()
  await expect(
    missed.getByRole('button', { name: /^Allowed once while you were away: Bash: make deploy/ }),
  ).toBeVisible()
  await expectFitsPhone(page, 'Missed with a Flow allow')
  await page.screenshot({ path: test.info().outputPath('phone-flow-missed.png') })
})

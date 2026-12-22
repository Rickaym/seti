import { awayItem, clearAway, started, transcriptText } from './support/away.js'
import { COMMAND_PROMPT, PERMISSION_PROMPT } from './support/fake-permission.js'
import { expect, test } from './support/fixtures.js'
import { reachStatusItem } from './support/frame.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'away-modes' })

test.afterEach(async ({ request }) => {
  await clearAway(request)
})

test('Away in Flow allows every held call once, a deploy included, and shows each in Missed', async ({
  page,
  request,
}) => {
  await page.goto('/#agents')
  await (await awayItem(page, false)).click()
  const pick = page.getByRole('dialog')
  await pick.getByRole('radio', { name: 'Flow' }).click()
  await expect(pick.getByRole('radio', { name: 'Flow' })).toHaveAttribute('aria-checked', 'true')
  await expect(
    pick.getByText(
      'Allows every request once while you are away, except lasting access changes. Deny rules still apply.',
    ),
  ).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('desktop-flow-pick.png') })
  await pick.getByRole('button', { name: 'Turn on' }).click()
  const on = async () => reachStatusItem(page, /^Away Flow on/)
  await expect(await on()).toBeVisible()

  const reads = await started(request, 'Flow read', `${COMMAND_PROMPT} git log --oneline`)
  const deploys = await started(request, 'Flow deploy', `Please ${PERMISSION_PROMPT}`)
  await expect.poll(async () => transcriptText(request, reads.id)).toContain('Deployed.')
  await expect.poll(async () => transcriptText(request, deploys.id)).toContain('Deployed.')

  await (await on()).click()
  await expect(page).toHaveURL(/#requests$/)
  const missed = page.getByRole('main').getByRole('region', { name: 'Missed' })
  await expect(missed.getByRole('button', { name: /^Allowed once while you were away: Bash: git log/ })).toBeVisible()
  await expect(
    missed.getByRole('button', { name: /^Allowed once while you were away: Bash: make deploy/ }),
  ).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('desktop-flow-missed.png') })
})

test('the Away card picks Hold or Flow', async ({ page }) => {
  await page.goto('/#settings/notifications')
  const modes = page.getByRole('main').getByRole('radiogroup', { name: 'Away mode' })
  await modes.getByRole('radio', { name: 'Flow' }).click()
  await expect(modes.getByRole('radio', { name: 'Flow' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('main')).toContainText(
    'Allows every request once while you are away, except lasting access changes.',
  )
  await modes.getByRole('radio', { name: 'Hold' }).click()
  await expect(modes.getByRole('radio', { name: 'Hold' })).toHaveAttribute('aria-checked', 'true')
})

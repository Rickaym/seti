import type { AgentPermissions } from '@seti/shared'
import { closeCardInfo, openCardInfo } from './support/card-info.js'
import { PERMISSION_DONE } from './support/fake-permission.js'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentAllowedThrice, NARROW_RULE, removeSeededRules, seedRules } from './support/rule-upkeep.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on a phone each rule shows its hits and the Stale toggle filters with a tap', async ({ page, request }) => {
  const seeded = await seedRules()
  try {
    await page.goto('/#settings/permissions')
    const rules = page.getByRole('region', { name: 'Global rules' })
    const row = (rule: string) => rules.getByRole('listitem').filter({ hasText: rule })
    await expect(row(seeded.used)).toContainText('12 hits, last 3 days ago')
    await expect(row(seeded.never)).toContainText('Never matched')
    await expectFitsPhone(page, 'rules with their hits')
    await row(seeded.used).scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath('rule-hits-phone.png') })

    const stale = rules.getByRole('button', { name: /^Stale \d+$/ })
    await expectTouchTarget(stale, 'Stale toggle')
    await stale.tap()
    await expect(row(seeded.used)).toHaveCount(0)
    await expect(row(seeded.unused).getByText('Stale', { exact: true })).toBeVisible()
    await expectFitsPhone(page, 'stale rules')
    await rules.getByRole('button', { name: `Remove allow rule ${seeded.unused}` }).tap()
    await expect(row(seeded.unused)).toHaveCount(0)
  } finally {
    await removeSeededRules(request, seeded)
  }
})

test('on a phone Just this fits the card and adds the narrow rule with a tap', async ({ page, request }) => {
  const id = await agentAllowedThrice(request, 'Phone narrow agent')
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('main').getByRole('region', { name: 'Permission request for Bash' })
  await expect(await openCardInfo(card)).toContainText(`Just this always allows only ${NARROW_RULE}`)
  await closeCardInfo(card)
  const narrow = card.getByRole('button', { name: 'Just this' })
  await expectTouchTarget(narrow, 'Just this')
  await expectFitsPhone(page, 'request with a narrow rule')
  await page.screenshot({ path: test.info().outputPath('narrow-rule-phone.png') })
  await narrow.tap()
  await expect(page.getByRole('main').getByText(PERMISSION_DONE, { exact: true })).toBeVisible()
  const own = (await apiData<AgentPermissions>(request, `/tasks/${id}/permissions`)).own
  expect(own.map((rule) => rule.rule)).toEqual([NARROW_RULE])
})

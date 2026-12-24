import type { AgentPermissions } from '@seti/shared'
import { closeCardInfo, openCardInfo } from './support/card-info.js'
import { PERMISSION_DONE } from './support/fake-permission.js'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentAllowedThrice, NARROW_RULE, removeSeededRules, seedRules } from './support/rule-upkeep.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('each rule shows its hits, and the Stale toggle lists the unused ones to remove', async ({ page, request }) => {
  const seeded = await seedRules()
  try {
    await page.goto('/#settings/permissions')
    const rules = page.getByRole('region', { name: 'Global rules' })
    const row = (rule: string) => rules.getByRole('listitem').filter({ hasText: rule })
    await expect(row(seeded.used)).toContainText('12 hits, last 3 days ago')
    await expect(row(seeded.used).getByText('Stale', { exact: true })).toHaveCount(0)
    await expect(row(seeded.unused)).toContainText('4 hits, last 40 days ago')
    await expect(row(seeded.unused).getByText('Stale', { exact: true })).toBeVisible()
    await expect(row(seeded.never)).toContainText('Never matched')
    await expect(row(seeded.never).getByText('Stale', { exact: true })).toBeVisible()

    const stale = rules.getByRole('button', { name: /^Stale \d+$/ })
    await expect(stale).toHaveAttribute('aria-pressed', 'false')
    await stale.click()
    await expect(stale).toHaveAttribute('aria-pressed', 'true')
    await expect(row(seeded.used)).toHaveCount(0)
    await expect(row(seeded.unused)).toBeVisible()
    await rules.getByRole('button', { name: `Remove allow rule ${seeded.never}` }).click()
    await expect(row(seeded.never)).toHaveCount(0)
    await stale.click()
    await expect(row(seeded.used)).toBeVisible()
  } finally {
    await removeSeededRules(request, seeded)
  }
})

test('after three allows of one command, Just this adds only that command for the agent', async ({ page, request }) => {
  const id = await agentAllowedThrice(request, 'Narrow agent')
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('main').getByRole('region', { name: 'Permission request for Bash' })
  await expect(await openCardInfo(card)).toContainText(`Just this always allows only ${NARROW_RULE}`)
  await closeCardInfo(card)
  await card.getByRole('button', { name: 'Just this' }).click()
  await expect(page.getByRole('main').getByText(PERMISSION_DONE, { exact: true })).toBeVisible()
  const own = (await apiData<AgentPermissions>(request, `/tasks/${id}/permissions`)).own
  expect(own.map((rule) => [rule.behavior, rule.rule])).toEqual([['allow', NARROW_RULE]])
})

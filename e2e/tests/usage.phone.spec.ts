import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { seedUsage } from './support/usage.js'

test('Usage fits a phone and narrows to an agent by touch', async ({ page }) => {
  const seeded = await seedUsage()
  await page.goto('/#settings/usage')
  const main = page.getByRole('main')
  const agent = main.getByRole('region', { name: 'Agents' }).getByRole('button', { name: seeded.agent })
  await agent.scrollIntoViewIfNeeded()
  await expectTouchTarget(agent, `the ${seeded.agent} filter`)
  await expectFitsPhone(page, 'the Usage page')

  await agent.tap()
  const clear = main.getByRole('button', { name: `Show every agent, not only ${seeded.agent}` })
  await expect(clear).toBeVisible()
  await expectTouchTarget(clear, 'the agent filter chip')
  const tools = main.getByRole('region', { name: 'Top tools' })
  const sort = tools.getByRole('button', { name: 'Errors' })
  await expectTouchTarget(sort, 'the Errors sort')
  await sort.tap()
  await expect(tools.getByRole('row').nth(1)).toContainText('Read')
  await expectFitsPhone(page, 'the Usage page for one agent')
})

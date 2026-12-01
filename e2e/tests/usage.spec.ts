import { expect, test } from './support/fixtures.js'
import { seedUsage } from './support/usage.js'

test('Usage shows tools, MCP servers, skills and asks, sorts, and narrows to one agent', async ({ page }) => {
  const seeded = await seedUsage()
  await page.goto('/#settings/usage')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'Usage' })).toBeVisible()

  const servers = main.getByRole('region', { name: 'MCP servers' })
  await expect(servers.getByRole('row').filter({ hasText: seeded.server })).toContainText('send_message 40')
  const skills = main.getByRole('region', { name: 'Skills' })
  const skill = skills.getByRole('row').filter({ hasText: seeded.skill }).getByRole('cell')
  await expect(skill.nth(1)).toHaveText('4')
  await expect(skill.nth(2)).toHaveText('1')
  await expect(
    main.getByRole('region', { name: "Seti's tools" }).getByRole('row', { name: /set_status/ }),
  ).toBeVisible()
  const asks = main.getByRole('region', { name: 'Permission load' })
  await expect(asks.getByRole('row').filter({ hasText: `${seeded.server}/send_message` })).toContainText('12')
  await expect(main.getByRole('region', { name: 'By hour' }).getByRole('img')).toBeVisible()

  await main.getByRole('region', { name: 'Agents' }).getByRole('button', { name: seeded.agent }).click()
  await expect(main.getByRole('button', { name: `Show every agent, not only ${seeded.agent}` })).toBeVisible()
  const tools = main.getByRole('region', { name: 'Top tools' })
  const rows = tools.getByRole('row')
  await expect(rows.nth(1)).toContainText('Bash')
  await expect(rows.nth(1)).toContainText('2.5%')
  await tools.getByRole('button', { name: 'Errors' }).click()
  await expect(tools.getByRole('columnheader', { name: 'Errors' })).toHaveAttribute('aria-sort', 'descending')
  await expect(rows.nth(1)).toContainText('Read')
  await expect(rows.nth(1)).toContainText('50%')

  await expect(main.getByText(seeded.elsewhere)).toHaveCount(0)
  await main.getByRole('combobox', { name: 'Workspace' }).click()
  await page.getByRole('option', { name: 'All workspaces' }).click()
  await expect(main.getByRole('region', { name: 'Top tools' }).getByText(seeded.elsewhere)).toBeVisible()
})

import { openAccessEdit } from './support/access-scroll.js'
import { expect, test } from './support/fixtures.js'
import { idleAgent, plantReach } from './support/reach.js'

test('the access dialog groups what the agent can reach, and a lever finds its switch', async ({ page }) => {
  const id = await idleAgent('Reach groups')
  const access = await openAccessEdit(page, id)
  const reach = access.getByRole('region', { name: 'Reach' })
  for (const label of ['Network', 'Keys', 'Tools', 'Files', 'Seti', 'Docker']) {
    await expect(reach.getByRole('button', { name: new RegExp(`^${label}\\b`) })).toBeVisible()
  }
  const seti = reach.getByRole('button', { name: /^Seti\b/ })
  await expect(seti).toContainText('1 on, 1 off')
  await expect(reach.getByRole('list', { name: 'Seti items' })).toHaveCount(0)

  await seti.click()
  const items = reach.getByRole('list', { name: 'Seti items' })
  const workers = items.getByRole('listitem').filter({ hasText: 'Workers' })
  await expect(workers).toContainText('Off by default for every agent')
  await expect(workers.locator('[data-slot="badge"]')).toHaveAttribute('data-variant', 'muted')
  await expect(items.getByRole('listitem').filter({ hasText: 'Seti control' }).getByRole('button')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('reach-seti-open.png') })

  await workers.getByRole('button', { name: 'Workers' }).click()
  await expect(access.getByRole('switch', { name: 'Workers' })).toBeFocused()
  await seti.click()
  await expect(items).toHaveCount(0)
})

test('an off item says why, offers its one lever, and never offers to leave the sandbox', async ({ page }) => {
  const id = await idleAgent('Reach levers')
  await plantReach(page, id)
  const access = await openAccessEdit(page, id)
  const reach = access.getByRole('region', { name: 'Reach' })

  await reach.getByRole('button', { name: /^Network\b/ }).click()
  const network = reach.getByRole('list', { name: 'Network items' })
  const refused = network.getByRole('listitem').filter({ hasText: 'api.vendor.test' })
  await expect(refused).toContainText('Refused 3 times: not on its allowlist')
  await refused.getByRole('button', { name: 'Allow host' }).click()
  await expect(page.getByText('Lets the agent reach api.vendor.test from its next request.')).toBeVisible()
  await page.keyboard.press('Escape')
  const other = network.getByRole('listitem').filter({ hasText: 'Other protocols' })
  await expect(other).toContainText('Only HTTP and HTTPS leave the sandbox')
  await expect(other.getByRole('button')).toHaveCount(0)

  await reach.getByRole('button', { name: /^Keys\b/ }).click()
  const github = reach.getByRole('list', { name: 'Keys items' }).getByRole('listitem').filter({ hasText: 'GitHub' })
  await expect(github).toContainText('Its credential has no GitHub token')
  await page.screenshot({ path: test.info().outputPath('reach-levers.png') })
  await github.getByRole('button', { name: 'Credentials' }).click()
  await expect(access).toBeHidden()
  await expect(page).toHaveURL(/#settings\/credentials$/)
})

import { expect, test } from './support/fixtures.js'
import { sectionButton } from './support/frame.js'
import { findNode, graphFilter, seedShipped } from './support/home.js'

test('Home is the landing page and counts what each agent shipped', async ({ page }) => {
  const agent = await seedShipped('Home shipped')
  await page.goto('/')
  await expect(page.getByRole('main').getByRole('heading', { name: 'Home' })).toBeVisible()
  await expect(sectionButton(page, 'Home')).toHaveAttribute('aria-current', 'page')
  const metrics = page.getByRole('complementary', { name: 'Metrics' })
  await expect(metrics.getByRole('heading', { name: 'Shipped' })).toBeVisible()
  await expect(metrics.getByRole('row', { name: /^Merged/ })).toBeVisible()
  await expect(metrics.getByRole('img', { name: /^Turns per day, last 30 days: now \d+ turns?,/ })).toBeVisible()
  const merged = metrics.getByRole('img', { name: /^Merged per day, last 30 days: now \d+ merged,/ })
  await merged.hover()
  await expect(metrics.getByText(/merged$/).last()).toBeVisible()
  const row = metrics.getByRole('button', { name: new RegExp(agent.title) })
  await expect(row).toContainText('1 turn')
  await expect(row).toContainText('1')
  await row.click()
  await expect(page).toHaveURL(new RegExp(`#agents/${agent.id}$`))
})

test('hovering a node shows its card, and clicking the node opens the agent', async ({ page }) => {
  test.slow()
  const agent = await seedShipped('Home hover')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.getByRole('complementary', { name: 'Metrics' }).getByText(agent.title)).toBeVisible()
  const found = await findNode(page, agent.title, async (x, y) => page.mouse.move(x, y))
  expect(found).not.toBeNull()
  const card = page.getByTestId('home-card')
  await expect(card).toContainText('Merged 30d')
  await page.mouse.click(found?.x ?? 0, found?.y ?? 0)
  await expect(page).toHaveURL(new RegExp(`#agents/${agent.id}$`))
})

test('graph filters sit in the Show menu and stay set after a reload', async ({ page }) => {
  await seedShipped('Home filters')
  await page.goto('/')
  const tools = await graphFilter(page, 'Tools')
  await expect(tools).toHaveAttribute('aria-checked', 'true')
  await expect(
    page.getByText(/^Graph of [1-9]\d* agents, \d+ running, with \d+ repos and \d+ subagents running$/),
  ).toBeAttached()
  await tools.click()
  await expect(tools).toHaveAttribute('aria-checked', 'false')
  await page.getByRole('menuitemcheckbox', { name: 'Archived' }).click()
  await page.reload()
  await expect(await graphFilter(page, 'Tools')).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByRole('menuitemcheckbox', { name: 'Archived' })).toHaveAttribute('aria-checked', 'true')
})

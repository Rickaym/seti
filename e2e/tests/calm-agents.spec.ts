import type { APIRequestContext, Page } from '@playwright/test'
import type { ArchivedTaskEntry } from '@seti/shared'
import { expectNoPrText, filterList, groupTitles, mockCalmPrs, rowOf, seedCalmAgents } from './support/calm-agents.js'
import { startCalm } from './support/calm-layout.js'
import { openSeedDb } from './support/db.js'
import { apiData, armed, expect, test, toasts } from './support/fixtures.js'
import { listMenuButton } from './support/frame.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { deployingAgent } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const tray = (page: Page) => sidebar(page).getByRole('region', { name: 'Needs you' })
const group = (page: Page, name: string) => sidebar(page).getByRole('region', { name, exact: true })
const hashOf = (page: Page) => new URL(page.url()).hash
const archivedIds = async (request: APIRequestContext) =>
  (await apiData<ArchivedTaskEntry[]>(request, '/tasks/archived')).map((task) => task.id)

test('the Calm sidebar lists agents in a Needs you tray, then Running and Idle with their counts', async ({ page }) => {
  const seeded = await seedCalmAgents()
  const name = (title: string) => `${seeded.prefix} ${title}`
  await startCalm(page)
  await mockCalmPrs(page)
  await page.goto('/#home')
  await filterList(sidebar(page), seeded.prefix)

  await expect(tray(page).getByRole('button', { name: /^Needs you/ })).toHaveText(/Needs you\s*2/)
  await expect(tray(page)).toHaveAttribute('data-tray', 'card')
  expect(
    Number.parseFloat(await tray(page).evaluate((node) => getComputedStyle(node).borderTopLeftRadius)),
  ).toBeGreaterThan(8)
  expect(await groupTitles(tray(page))).toEqual([name('upgrade Postgres'), name('flaky cart test')])
  await expect(rowOf(tray(page), seeded.blocked)).toContainText('Asks to run terraform apply')
  await expect(rowOf(tray(page), seeded.asking)).toContainText('Asked in its reply')
  await expect(rowOf(tray(page), seeded.blocked).locator('[data-glyph="blocked"]')).toBeVisible()
  await expect(rowOf(tray(page), seeded.asking).locator('[data-glyph="asking"]')).toBeVisible()

  await expect(group(page, 'Running').getByRole('heading')).toHaveText(/Running\s*1/)
  const running = rowOf(group(page, 'Running'), seeded.running)
  await expect(running.getByLabel('1 of 2 steps done')).toHaveText('1/2')
  await expect(running).toContainText('Editing orders')
  await expect(running.locator('[data-glyph="running"]')).toBeVisible()

  await expect(group(page, 'Idle').getByRole('heading')).toHaveText(/Idle\s*4/)
  const idle = group(page, 'Idle')
  await expect(rowOf(idle, seeded.passing)).toContainText('retry captures')
  await expectNoPrText(sidebar(page))
  await expect(rowOf(idle, seeded.merged).locator('[data-glyph="complete"]')).toBeVisible()
  await expect(rowOf(idle, seeded.plain).locator('[data-glyph="idle"]')).toBeVisible()

  const plain = rowOf(idle, seeded.plain)
  await expect(plain).toHaveCSS('border-bottom-width', '0px')
  expect(Number.parseFloat(await plain.evaluate((row) => getComputedStyle(row).borderTopLeftRadius))).toBeGreaterThan(4)

  await plain.click()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${seeded.plain}`)
  await expect(plain).toHaveAttribute('aria-current', 'true')

  await rowOf(idle, seeded.failing).click()
  const chip = page.getByRole('main').locator('[data-pr-chip]')
  await expect(chip).toContainText('#486')
  await expect(chip).toContainText('1 failing')
  await expectNoPrText(sidebar(page))
})

test('the diamond marks needs you in the sky bar, the Requests row and the open agent', async ({ page, request }) => {
  const agent = await deployingAgent(request, 'Calm diamond')
  await startCalm(page)
  await page.goto(`/#agents/${agent.id}`)
  const needsYou = page.getByRole('banner').getByRole('button', { name: /needs? you$/ })
  await expect(needsYou.locator('[data-glyph="blocked"]')).toBeVisible()
  await expect(needsYou.locator('svg.lucide')).toHaveCount(0)

  const requests = sidebar(page).getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Requests' })
  await expect(requests.locator('[data-section-count] [data-glyph="blocked"]')).toBeVisible()
  await expect(requests).toHaveAccessibleDescription(/waits? on you$/)

  const mark = page.getByRole('main').locator('[data-status-mark="blocked"]').first()
  await expect(mark).toHaveText('Needs you')
  await expect(mark.locator('[data-glyph="blocked"]')).toBeVisible()
  await expect(page.getByRole('main').locator('[data-slot="badge"]').filter({ hasText: 'waits on you' })).toHaveCount(0)
})

test("Archive shows on a row on hover and on every row from a group heading's menu", async ({ page, request }) => {
  const seeded = await seedCalmAgents()
  await startCalm(page)
  await mockCalmPrs(page)
  await page.goto('/#home')
  await filterList(sidebar(page), seeded.prefix)
  const plainTitle = `${seeded.prefix} plain idle`
  const archive = sidebar(page).getByRole('button', { name: `Archive ${plainTitle}`, exact: true })
  await expect(archive).toHaveCSS('opacity', '0')
  await rowOf(sidebar(page), seeded.plain).hover()
  await expect(archive).toHaveCSS('opacity', '1')
  await archive.hover()
  await expect(page.getByRole('tooltip')).toContainText('Archive: leaves the list until you restore it')
  await archive.click()
  await expect(toasts(page).filter({ hasText: `Archived "${plainTitle}"` })).toBeVisible()
  await expect(sidebar(page).locator(`[data-task-id="${seeded.plain}"]`)).toHaveCount(0)
  expect(await archivedIds(request)).toContain(seeded.plain)

  await listMenuButton(sidebar(page)).click()
  await page.getByRole('menuitemcheckbox', { name: 'Archive agents' }).click()
  await page.keyboard.press('Escape')
  const mergedTitle = `${seeded.prefix} rotate certificates`
  await expect(sidebar(page).getByRole('button', { name: `Archive ${mergedTitle}`, exact: true })).toBeVisible()
  const runningArchive = sidebar(page).getByRole('button', { name: `Archive ${seeded.prefix} paginate orders` })
  await expect(runningArchive).toHaveAttribute('aria-disabled', 'true')
  await (await armed(sidebar(page).getByRole('button', { name: `Archive ${mergedTitle}`, exact: true }))).click()
  await expect(sidebar(page).locator(`[data-task-id="${seeded.merged}"]`)).toHaveCount(0)

  await group(page, 'Idle').locator('[data-list-heading]').click({ button: 'right' })
  await page.getByRole('menuitemcheckbox', { name: 'Archived' }).click()
  const archived = sidebar(page).getByRole('list', { name: 'Archived agents' })
  await expect(archived.locator(`[data-task-id="${seeded.plain}"] [data-glyph="archived"]`)).toBeVisible()
})

test('Up and Down move through the groups, and the rail shows each agent as its glyph', async ({ page }) => {
  const seeded = await seedCalmAgents()
  await startCalm(page)
  await mockCalmPrs(page)
  await page.goto('/#home')
  await filterList(sidebar(page), seeded.prefix)
  await rowOf(tray(page), seeded.asking).focus()
  await page.keyboard.press('ArrowDown')
  await expect(rowOf(group(page, 'Running'), seeded.running)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(rowOf(group(page, 'Idle'), seeded.passing)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(rowOf(tray(page), seeded.asking)).toBeFocused()
  await page.keyboard.press('Home')
  await expect(rowOf(tray(page), seeded.blocked)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => hashOf(page)).toBe(`#agents/${seeded.blocked}`)

  await page.keyboard.press('Control+b')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  const rail = sidebar(page).getByRole('navigation', { name: 'Agents' })
  const blocked = rail.getByRole('button', { name: `${seeded.prefix} upgrade Postgres, waits on you` })
  await expect(blocked).toHaveAttribute('aria-current', 'true')
  await expect(blocked.locator('[data-glyph="blocked"]')).toBeVisible()
  await expect(page.getByRole('main').getByRole('heading', { name: 'Agents' })).toHaveCount(0)
  await expect(rail.getByRole('button', { name: `${seeded.prefix} paginate orders, running` })).toBeVisible()
  const plain = rail.getByRole('button', { name: `${seeded.prefix} plain idle, idle` })
  await plain.hover()
  await expect(page.getByRole('tooltip')).toContainText(`${seeded.prefix} plain idle`)
  await plain.click()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${seeded.plain}`)
  await expect(plain).toHaveAttribute('aria-current', 'true')

  await blocked.focus()
  const next = await blocked.evaluate((button) => button.nextElementSibling?.getAttribute('aria-label') ?? '')
  await page.keyboard.press('ArrowDown')
  await expect(rail.getByRole('button', { name: next, exact: true })).toBeFocused()
})

test('the workspace row heads the sidebar, and an agent colour is a rounded tick by its glyph', async ({ page }) => {
  const seeded = await seedCalmAgents()
  const db = openSeedDb()
  await db.run('UPDATE task SET color = ? WHERE id IN (?, ?)', '#5488ec', seeded.plain, seeded.blocked)
  await db.close()
  await startCalm(page)
  await mockCalmPrs(page)
  await page.goto(`/#agents/${seeded.plain}`)
  await filterList(sidebar(page), seeded.prefix)

  const switcher = sidebar(page).getByRole('button', { name: /^Workspace: / })
  const newAgent = sidebar(page).getByRole('button', { name: 'New agent', exact: true }).first()
  const above = await switcher.boundingBox()
  const below = await newAgent.boundingBox()
  expect((above?.y ?? 0) + (above?.height ?? 0)).toBeLessThanOrEqual(below?.y ?? 0)
  const radius = (node: Element) => getComputedStyle(node).borderTopLeftRadius
  expect(Number.parseFloat(await switcher.evaluate(radius))).toBeGreaterThan(4)
  await switcher.click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitemradio', { checked: true })).toHaveCount(1)
  expect(Number.parseFloat(await menu.evaluate(radius))).toBeGreaterThan(8)
  await page.keyboard.press('Escape')
  await expectTicks(page, seeded)
})

async function expectTicks(page: Page, seeded: Awaited<ReturnType<typeof seedCalmAgents>>): Promise<void> {
  for (const row of [rowOf(group(page, 'Idle'), seeded.plain), rowOf(tray(page), seeded.blocked)]) {
    const tick = row.locator('[data-agent-tick]')
    await expect(tick).toBeVisible()
    await expect(row).toHaveCSS('background-image', 'none')
    const tickBox = await tick.boundingBox()
    const glyphBox = await row.locator('[data-glyph]').boundingBox()
    expect((tickBox?.x ?? 0) + (tickBox?.width ?? 0)).toBeLessThan(glyphBox?.x ?? 0)
    expect(tickBox?.height ?? 0).toBeLessThanOrEqual(16)
  }
  await expect(rowOf(group(page, 'Idle'), seeded.plain)).toHaveAttribute('aria-current', 'true')
  await expect(rowOf(group(page, 'Idle'), seeded.passing).locator('[data-agent-tick]')).toHaveCount(0)

  await page.keyboard.press('Control+b')
  const rail = sidebar(page).getByRole('navigation', { name: 'Agents' })
  await expect(rail.locator(`[data-task-id="${seeded.plain}"] [data-agent-tick]`)).toBeVisible()
  await page.keyboard.press('Control+b')
}

test('with the Calm layout off the agent list keeps its classic groups', async ({ page }) => {
  const seeded = await seedCalmAgents()
  await page.goto('/#agents')
  const main = page.getByRole('main')
  await filterList(main, seeded.prefix)
  await expect(main.getByRole('region', { name: 'Needs you' })).toBeVisible()
  await expect(main.getByRole('region', { name: 'Other agents' })).toBeVisible()
  await expect(main.locator('[data-tray]')).toHaveCount(0)
  await expect(main.locator('[data-glyph]')).toHaveCount(0)
  await expect(main.locator(`[data-task-id="${seeded.plain}"] button`).first()).toHaveCSS('border-bottom-width', '1px')
  await expect(page.getByRole('main').getByRole('button', { name: 'New agent', exact: true })).toBeVisible()
})

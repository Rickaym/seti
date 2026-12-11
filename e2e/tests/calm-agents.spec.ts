import type { APIRequestContext, Page } from '@playwright/test'
import type { ArchivedTaskEntry } from '@seti/shared'
import { filterList, groupTitles, mockCalmPrs, rowOf, seedCalmAgents } from './support/calm-agents.js'
import { startCalm } from './support/calm-layout.js'
import { apiData, armed, expect, test, toasts } from './support/fixtures.js'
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
  await expect(rowOf(idle, seeded.passing).locator('[data-row-pr]')).toHaveText('#482passing')
  const failing = rowOf(idle, seeded.failing).locator('[data-row-pr]')
  await expect(failing).toHaveAccessibleName('PR 486, 1 check fails')
  await expect(failing.getByText('1 failing')).toHaveClass(/text-destructive/)
  await expect(rowOf(idle, seeded.passing).locator('.text-destructive')).toHaveCount(0)
  await expect(rowOf(idle, seeded.merged).locator('[data-glyph="complete"]')).toBeVisible()
  await expect(rowOf(idle, seeded.merged).locator('[data-row-pr]')).toHaveText('#479merged')
  await expect(rowOf(idle, seeded.plain).locator('[data-glyph="idle"]')).toBeVisible()

  const plain = rowOf(idle, seeded.plain)
  await expect(plain).toHaveCSS('border-bottom-width', '0px')
  expect(Number.parseFloat(await plain.evaluate((row) => getComputedStyle(row).borderTopLeftRadius))).toBeGreaterThan(4)

  await plain.click()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${seeded.plain}`)
  await expect(plain).toHaveAttribute('aria-current', 'true')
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
  await expect(mark).toHaveText('Waits on you')
  await expect(mark.locator('[data-glyph="blocked"]')).toBeVisible()
  await expect(page.getByRole('main').locator('[data-slot="badge"]').filter({ hasText: 'waits on you' })).toHaveCount(0)
})

test('Archive shows on a row on hover and on every row from the list menu', async ({ page, request }) => {
  const seeded = await seedCalmAgents()
  await startCalm(page)
  await mockCalmPrs(page)
  await page.goto('/#home')
  await filterList(sidebar(page), seeded.prefix)
  const plainTitle = `${seeded.prefix} plain idle`
  const archive = sidebar(page).getByRole('button', { name: `Archive ${plainTitle}`, exact: true })
  await expect(archive).toHaveCSS('opacity', '0')
  await rowOf(sidebar(page), seeded.passing).hover()
  await expect(rowOf(sidebar(page), seeded.passing).locator('[data-row-pr]').locator('..')).toHaveCSS('opacity', '0')
  await rowOf(sidebar(page), seeded.plain).hover()
  await expect(archive).toHaveCSS('opacity', '1')
  await archive.hover()
  await expect(page.getByRole('tooltip')).toContainText('Archive: leaves the list until you restore it')
  await archive.click()
  await expect(toasts(page).filter({ hasText: `Archived "${plainTitle}"` })).toBeVisible()
  await expect(sidebar(page).locator(`[data-task-id="${seeded.plain}"]`)).toHaveCount(0)
  expect(await archivedIds(request)).toContain(seeded.plain)

  await sidebar(page).getByRole('button', { name: 'More list actions' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Archive agents' }).click()
  await page.keyboard.press('Escape')
  const mergedTitle = `${seeded.prefix} rotate certificates`
  await expect(sidebar(page).getByRole('button', { name: `Archive ${mergedTitle}`, exact: true })).toBeVisible()
  const runningArchive = sidebar(page).getByRole('button', { name: `Archive ${seeded.prefix} paginate orders` })
  await expect(runningArchive).toHaveAttribute('aria-disabled', 'true')
  await (await armed(sidebar(page).getByRole('button', { name: `Archive ${mergedTitle}`, exact: true }))).click()
  await expect(sidebar(page).locator(`[data-task-id="${seeded.merged}"]`)).toHaveCount(0)

  await sidebar(page).getByRole('button', { name: 'More list actions' }).click()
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

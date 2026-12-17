import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { readyEaHealth } from './support/calm-ea.js'
import { expect, test } from './support/fixtures.js'
import { eaRow, sidebar } from './support/frame.js'
import { resetSampleMod, setModEnabled } from './support/mods.js'

const LINE = 'Hello from the sample card'

const card = (page: Page) => sidebar(page).locator('[data-slot="sidebar-card"]')

/** Turns the sample mod on with its card in one mode: off, line, tall or throw. */
async function sampleCard(request: APIRequestContext, mode: 'off' | 'line' | 'tall' | 'throw'): Promise<void> {
  await setModEnabled(request, 'sample', true)
  const response = await request.patch('/api/mods/sample', { data: { settings: { card: mode } } })
  expect(response.status(), await response.text()).toBe(200)
}

async function box(locator: Locator) {
  await expect(locator).toBeVisible()
  const found = await locator.boundingBox()
  expect(found).not.toBeNull()
  return found ?? { x: 0, y: 0, width: 0, height: 0 }
}

/** Where the agent's row and the EA row sit, which a card must leave where they were. */
const anchors = async (page: Page, agent: string) => ({
  agent: (await box(sidebar(page).getByText(agent, { exact: true }))).y,
  ea: (await box(eaRow(page))).y,
})

test.afterEach(async ({ request }) => {
  await resetSampleMod(request)
})

test('a mod card sits above the EA row, takes no room while empty, and never moves the agents', async ({
  page,
  request,
}) => {
  const agent = 'Agent under the card'
  await seedIdleAgent(agent)
  await sampleCard(request, 'off')
  await page.goto('/#home')
  await expect(card(page)).toHaveCount(1)
  await expect(card(page)).toBeHidden()
  expect(await card(page).boundingBox()).toBeNull()
  const before = await anchors(page, agent)

  await sampleCard(request, 'line')
  await page.reload()
  await expect(card(page)).toHaveAccessibleName('Sample card')
  await expect(card(page)).toContainText(LINE)
  const shown = await box(card(page))
  const ea = await box(eaRow(page))
  expect(shown.y + shown.height).toBeLessThanOrEqual(ea.y)
  expect(ea.y - (shown.y + shown.height)).toBeLessThanOrEqual(12)
  expect(await anchors(page, agent)).toEqual(before)

  await card(page).getByRole('button', { name: 'Sample details' }).click()
  await expect(page.getByRole('dialog').getByText('The sample card shows its greeting.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await sampleCard(request, 'tall')
  await page.reload()
  await expect(card(page)).toContainText('A second line')
  expect((await box(card(page))).height).toBeGreaterThan(shown.height)
  expect(await anchors(page, agent)).toEqual(before)
})

test('the collapsed rail shows the card in its compact form, with the line as its tooltip', async ({
  page,
  request,
}) => {
  await sampleCard(request, 'line')
  await page.goto('/#home')
  await expect(card(page)).toContainText(LINE)
  await sidebar(page).getByRole('button', { name: 'Sidebar', exact: true }).click()
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')

  const compact = card(page)
  await expect(compact).toHaveAttribute('data-compact', '')
  await expect(compact).not.toContainText(LINE)
  const icon = compact.getByRole('img', { name: 'Sample card' })
  const mark = await box(icon)
  expect(mark.width).toBeLessThanOrEqual(32)
  expect(mark.height).toBeLessThanOrEqual(32)
  expect(mark.y + mark.height).toBeLessThanOrEqual((await box(eaRow(page))).y)
  await icon.hover()
  await expect(page.getByRole('tooltip')).toHaveText(LINE)
})

test.describe('a card that throws', () => {
  test.use({ allowedConsoleErrors: [/sample card failed on purpose|Seti could not render Sample card/] })

  test('stays inside its card, and the sidebar keeps working', async ({ page, request }) => {
    const agent = 'Agent beside a broken card'
    const id = await seedIdleAgent(agent)
    await sampleCard(request, 'throw')
    await readyEaHealth(page)
    await page.goto('/#home')
    await expect(card(page).getByRole('button', { name: 'Sample card could not be shown. Reload it' })).toBeVisible()

    await eaRow(page).getByRole('button', { name: /^EA/ }).first().click()
    await expect.poll(() => new URL(page.url()).hash).toBe('#ea')
    await sidebar(page).getByText(agent, { exact: true }).click()
    await expect.poll(() => new URL(page.url()).hash).toBe(`#agents/${id}`)
    await expect(page.getByRole('main').getByText(agent).first()).toBeVisible()
  })
})

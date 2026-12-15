import type { Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { seedCalmAgents } from './support/calm-agents.js'
import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import { railToolsButton, railToolsMenu, sidebar } from './support/frame.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'

/** Real scrollbars, as a desktop browser draws them, so a scrolling rail shows its gutter. */
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] }, timezoneId: midMorningZone() })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

/** How far each rail item's centre sits from the centre of the rail's own width. */
async function offCentre(page: Page): Promise<Record<string, number>> {
  return sidebar(page).evaluate((aside) => {
    const middle = aside.getBoundingClientRect().left + aside.clientLeft + aside.clientWidth / 2
    const items = aside.querySelectorAll<HTMLElement>('button, [data-slot="sidebar-card"]')
    const off: Record<string, number> = {}
    for (const item of items) {
      const box = item.getBoundingClientRect()
      if (box.width > 0 && box.height > 0) {
        const name = item.getAttribute('aria-label') ?? item.dataset.slot ?? item.tagName
        off[name] = Math.abs(box.left + box.width / 2 - middle)
      }
    }
    return off
  })
}

async function expectCentred(page: Page, where: string): Promise<void> {
  const off = await offCentre(page)
  expect(Object.keys(off).length, where).toBeGreaterThan(8)
  for (const [name, distance] of Object.entries(off)) {
    expect(distance, `${where}: ${name}`).toBeLessThanOrEqual(0.5)
  }
}

test('every rail item shares the rail centre line, the toggle included, while the agents scroll', async ({
  page,
  request,
}) => {
  await seedCalmAgents()
  for (let index = 0; index < 12; index += 1) {
    await seedIdleAgent(`Rail filler ${String(index)}`)
  }
  await richStatusOn(request, true)
  await serveDiskHealth(page, diskHealth('warning'))
  await page.setViewportSize({ width: 1280, height: 700 })
  await page.goto('/#home')
  await page.keyboard.press('Control+b')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  await expect(sidebar(page).locator('[data-slot="sidebar-card"]')).toBeVisible()
  await expect(railToolsButton(page)).toBeVisible()
  const agents = sidebar(page).getByRole('navigation', { name: 'Agents' }).locator('..')
  expect(await agents.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await expectCentred(page, scheme)
  }
  await page.keyboard.press('Control+b')
})

test('the rail fits a short window: the foot is whole and the tools need no scrolling', async ({ page }) => {
  await seedCalmAgents()
  await page.setViewportSize({ width: 1280, height: 700 })
  await page.goto('/#home')
  await page.keyboard.press('Control+b')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  const tools = await railToolsButton(page).boundingBox()
  expect((tools?.y ?? 0) + (tools?.height ?? 0)).toBeLessThanOrEqual(700)
  await expect(sidebar(page).getByRole('navigation', { name: 'Tools' })).toHaveCount(0)

  await railToolsButton(page).focus()
  await page.keyboard.press('Enter')
  const menu = railToolsMenu(page)
  const grid = menu.getByRole('navigation', { name: 'Tools' })
  await expect(grid.getByRole('button', { name: 'Away' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(grid.getByRole('button').nth(1)).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(grid.getByRole('button', { name: 'Away' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(railToolsButton(page)).toBeFocused()

  await railToolsButton(page).click()
  await grid.getByRole('button', { name: 'Settings' }).click()
  await expect(menu).toHaveCount(0)
  await expect(page).toHaveURL(/#settings/)
  await page.keyboard.press('Control+b')
})

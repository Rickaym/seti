import type { Locator, Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { agentHeader } from './support/calm-header.js'
import { expectTab, openProcesses, panelTab } from './support/calm-panel.js'
import { expect, test } from './support/fixtures.js'

const splitter = (page: Page, name: string) => page.getByRole('separator', { name })

/** The pane a splitter resizes is the element it sits in. */
const paneOf = (handle: Locator) => handle.locator('xpath=..')

async function width(locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return Math.round(box?.width ?? 0)
}

/** Drags the splitter's centre `dx` pixels sideways in a few steps, as a hand would. */
async function drag(page: Page, handle: Locator, dx: number): Promise<void> {
  await handle.hover()
  const box = await handle.boundingBox()
  expect(box).not.toBeNull()
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx / 2, y, { steps: 4 })
  await page.mouse.move(x + dx, y, { steps: 4 })
  await page.mouse.up()
}

test('the sidebar resizes by drag, keeps its width across a reload and resets on double-click', async ({ page }) => {
  await seedIdleAgent('Pane resize agent')
  await page.goto('/#agents')
  const handle = splitter(page, 'Resize sidebar')
  const list = paneOf(handle)
  await expect(handle).toHaveAttribute('aria-valuenow', '288')
  expect(await width(list)).toBe(288)

  await drag(page, handle, 120)
  await expect.poll(async () => width(list)).toBe(408)
  await expect(handle).toHaveAttribute('aria-valuenow', '408')

  await page.reload()
  await expect.poll(async () => width(paneOf(splitter(page, 'Resize sidebar')))).toBe(408)

  await splitter(page, 'Resize sidebar').dblclick()
  await expect.poll(async () => width(list)).toBe(288)
  await page.reload()
  await expect.poll(async () => width(paneOf(splitter(page, 'Resize sidebar')))).toBe(288)
})

test('a drag stops at the pane limits', async ({ page }) => {
  await page.goto('/#agents')
  const handle = splitter(page, 'Resize sidebar')
  const list = paneOf(handle)
  await drag(page, handle, -400)
  await expect.poll(async () => width(list)).toBe(240)
  await drag(page, handle, 900)
  await expect.poll(async () => width(list)).toBe(448)
  await handle.dblclick()
})

test('splitters take arrow keys, Home and End, and the keyed width persists', async ({ page }) => {
  await page.goto('/#settings')
  const handle = splitter(page, 'Resize sidebar')
  const list = paneOf(handle)
  await handle.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(handle).toHaveAttribute('aria-valuenow', String(288 + 32))
  await page.keyboard.press('End')
  await expect.poll(async () => width(list)).toBe(448)
  await page.keyboard.press('Home')
  await expect.poll(async () => width(list)).toBe(240)
  await page.keyboard.press('PageUp')
  await expect.poll(async () => width(list)).toBe(304)

  await page.reload()
  await expect.poll(async () => width(paneOf(splitter(page, 'Resize sidebar')))).toBe(304)
  await splitter(page, 'Resize sidebar').dblclick()
})

test('the group chat, Files and Processes panels resize from their left edge', async ({ page }) => {
  test.setTimeout(60_000)
  const id = await seedIdleAgent('Pane resize panels')
  await page.goto(`/#agents/${id}`)
  await page.getByRole('button', { name: 'Group chat', exact: true }).first().click()
  const chat = splitter(page, 'Resize group chat')
  const before = await width(paneOf(chat))
  await drag(page, chat, -64)
  await expect.poll(async () => width(paneOf(chat))).toBe(before + 64)
  await chat.dblclick()
  await expect.poll(async () => width(paneOf(chat))).toBe(before)
  await page.getByRole('button', { name: 'Group chat', exact: true }).first().click()

  await agentHeader(page).getByRole('button', { name: 'Files', exact: true }).click()
  await expectTab(page, 'Files')
  const panel = splitter(page, 'Resize panel')
  const filesBefore = await width(paneOf(panel))
  await panel.focus()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => width(paneOf(panel))).toBe(filesBefore + 16)
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => width(paneOf(panel))).toBe(filesBefore)

  await panelTab(page, 'Processes').click()
  await expectTab(page, 'Processes')
  expect(await width(paneOf(panel))).toBe(filesBefore)
  await drag(page, panel, -100)
  await expect.poll(async () => width(paneOf(panel))).toBe(filesBefore + 100)
  await page.reload()
  await openProcesses(page)
  await expect.poll(async () => width(paneOf(splitter(page, 'Resize panel')))).toBe(filesBefore + 100)
  await splitter(page, 'Resize panel').dblclick()
  await expect.poll(async () => width(paneOf(splitter(page, 'Resize panel')))).toBe(filesBefore)
})

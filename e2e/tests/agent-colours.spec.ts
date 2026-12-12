import type { Locator, Page } from '@playwright/test'
import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { colourIn, roundBox } from './support/agent-colour.js'
import { expandColors, openAgentSettings } from './support/agent-settings.js'
import { agentHeader } from './support/calm-header.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { tileHeader } from './support/frame.js'
import { openInGrid, toggleGrid } from './support/grid.js'

/** The stripe and tint the page fitted for an element's agent colour, as computed rgb(). */
async function inkOf(element: Locator): Promise<{ stripe: string; tint: string }> {
  return element.evaluate((el) => {
    const probe = document.createElement('span')
    el.append(probe)
    const read = (variable: string) => {
      probe.style.color = `var(${variable})`
      return getComputedStyle(probe).color
    }
    const ink = { stripe: read('--agent-stripe'), tint: read('--agent-tint') }
    probe.remove()
    return ink
  })
}

const shadowOf = async (element: Locator) => element.evaluate((el) => getComputedStyle(el).boxShadow)

async function openColours(page: Page): Promise<Locator> {
  const dialog = await openAgentSettings(page)
  await expandColors(dialog)
  return dialog
}

async function closeColours(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

const colourOf = async (request: Parameters<typeof apiData>[0], id: string) =>
  (await apiData<Task>(request, `/tasks/${id}`)).color

test('a preset or a typed hex marks the row, header, grid frame and reply box, persists, and None clears', async ({
  page,
  request,
}) => {
  const title = unique('Painted agent')
  const id = await seedIdleAgent(title)
  await page.goto(`/#agents/${id}`)
  const main = page.getByRole('main')
  const row = page.locator(`[data-task-id="${id}"] [data-row-nav]`)
  const rowTick = row.locator('[data-agent-tick]')
  const headerTick = agentHeader(page).locator('[data-agent-tick]')

  let dialog = await openColours(page)
  const swatches = dialog.getByRole('group', { name: 'Color' })
  await expect(swatches.getByRole('button')).toHaveCount(15)
  await expect(swatches.getByRole('button', { name: 'None' })).toHaveAttribute('aria-pressed', 'true')
  await swatches.getByRole('button', { name: 'Teal', exact: true }).click()
  await expect(swatches.getByRole('button', { name: 'Teal', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => colourOf(request, id)).toBe('#3baca6')
  await expect(dialog.getByRole('button', { name: 'Colour Teal' })).toHaveAttribute('aria-expanded', 'true')
  await expect(dialog.getByRole('textbox', { name: 'Hex colour' })).toHaveValue('#3baca6')
  await closeColours(page)
  await expect(row).toHaveAttribute('data-agent-color', '#3baca6')
  const teal = await inkOf(row)
  await expect(rowTick).toHaveCSS('background-color', teal.stripe)
  await expect(row).toHaveCSS('background-color', await colourIn(row, '--agent-faint'))
  await expect(headerTick).toHaveCSS('background-color', teal.stripe)

  dialog = await openColours(page)
  const hex = dialog.getByRole('textbox', { name: 'Hex colour' })
  await hex.fill('#38g')
  await expect(hex).toHaveAttribute('aria-invalid', 'true')
  await hex.fill('#38F')
  const preview = dialog.getByTestId('agent-color-preview')
  await expect(preview).toHaveAttribute('data-agent-color', '#3388ff')
  await hex.press('Enter')
  await expect.poll(async () => colourOf(request, id)).toBe('#3388ff')
  await expect(dialog.getByRole('group', { name: 'Color' }).getByRole('button', { pressed: true })).toHaveCount(0)
  const previewInk = await inkOf(preview)
  await closeColours(page)

  const check = async () => {
    await expect(row).toHaveAttribute('data-agent-color', '#3388ff')
    const ink = await inkOf(row)
    expect(ink).toEqual(previewInk)
    expect(ink.stripe).not.toBe(teal.stripe)
    await expect(rowTick).toHaveCSS('background-color', ink.stripe)
    await expect(headerTick).toHaveCSS('background-color', ink.stripe)
    const reply = main.getByRole('combobox', { name: 'Reply' })
    await reply.click()
    await expect(reply).toHaveCSS('caret-color', ink.stripe)
    const ring = await colourIn(roundBox(page), '--agent-ring')
    await expect.poll(async () => shadowOf(roundBox(page))).toContain(ring)
    return ink
  }
  const light = await check()
  await page.reload()
  await check()

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(async () => (await inkOf(row)).stripe).not.toBe(light.stripe)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(async () => (await inkOf(row)).stripe).toBe(light.stripe)

  await page.keyboard.press('Control+k')
  await page.getByRole('combobox').fill('#3388ff')
  const option = page.getByRole('option', { name: new RegExp(title) })
  await expect(option.locator('[data-agent-tick]')).toHaveAttribute('data-agent-color', '#3388ff')
  await page.keyboard.press('Escape')

  await openInGrid(page)
  const panel = page.locator('[data-grid-panel]').filter({ has: page.getByRole('heading', { name: title }) })
  await expect(panel).toHaveAttribute('data-agent-color', '#3388ff')
  await expect(tileHeader(panel).locator('[data-agent-tick]')).toHaveCSS('background-color', light.stripe)
  await toggleGrid(page)

  dialog = await openColours(page)
  await dialog.getByRole('group', { name: 'Color' }).getByRole('button', { name: 'None' }).click()
  await expect.poll(async () => colourOf(request, id)).toBeNull()
  await closeColours(page)
  await expect(row).not.toHaveAttribute('data-agent-color')
  await expect(rowTick).toHaveCount(0)
  await expect(headerTick).toHaveCount(0)
})

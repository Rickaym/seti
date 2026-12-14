import type { Locator, Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { menu, menuButton } from './support/frame.js'
import { PAGE_BAR_PX } from './support/page-bars.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { createWorkspace } from './support/workspaces.js'

/** The gutter every phone page keeps at both sides, in its header and around its cards. */
const GUTTER_PX = 12

const bar = (page: Page) => page.getByRole('main').locator('[data-slot="page-bar"]').filter({ visible: true }).first()

const box = async (locator: Locator) =>
  locator.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height }
  })

const paddingRight = async (locator: Locator) =>
  locator.evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingRight))

test('every phone page header is one row of the shared height with the gutter at its end', async ({ page }) => {
  const id = await seedIdleAgent('Phone pages header')
  for (const hash of ['agents', 'home', 'requests', 'context', 'settings', 'settings/general', 'ea', `agents/${id}`]) {
    await page.goto(`/#${hash}`)
    const header = bar(page)
    await expect(header, hash).toBeVisible()
    expect((await box(header)).height, hash).toBe(PAGE_BAR_PX)
    if (!hash.startsWith('agents/')) {
      expect(await paddingRight(header), hash).toBe(GUTTER_PX)
    }
    await expectFitsPhone(page, hash)
  }
})

test('the Home header keeps its tools on the title row, centred on it', async ({ page }) => {
  await page.goto('/#home')
  const header = bar(page)
  const title = header.getByRole('heading', { name: 'Home', level: 1 })
  const tools = header.getByRole('button')
  await expect(tools.first()).toBeVisible()
  const titleBox = await box(title)
  for (const tool of await tools.all()) {
    const toolBox = await box(tool)
    expect(Math.abs((toolBox.top + toolBox.bottom) / 2 - (titleBox.top + titleBox.bottom) / 2)).toBeLessThan(1.5)
  }
})

test('More keeps its cards in the gutter and corners of the settings cards under them', async ({ page }) => {
  await page.goto('/#agents')
  await menuButton(page).tap()
  const more = menu(page)
  const ea = more.getByRole('button', { name: 'Shortcuts', exact: true }).locator('..')
  const general = more.getByRole('button', { name: 'General', exact: true }).locator('..')
  const [own, groups] = [await box(ea), await box(general)]
  expect(own.left).toBe(GUTTER_PX)
  expect(own.left).toBe(groups.left)
  expect(own.right).toBe(groups.right)
  const radius = async (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)
  expect(await radius(ea)).toBe(await radius(general))
})

test('the Context list marks no row as open while the list fills the phone', async ({ page }) => {
  await page.goto('/#context')
  await expect(page.getByRole('main').getByRole('heading', { name: 'Context', level: 1 })).toBeVisible()
  await expect(page.getByRole('main').locator('[aria-current="page"]')).toHaveCount(0)
})

test('the message box keeps the model whole by showing the mode as its icon', async ({ page }) => {
  const id = await seedIdleAgent('Phone pills')
  await page.goto(`/#agents/${id}`)
  const model = page.getByRole('button', { name: /^Model: / })
  const mode = page.getByRole('button', { name: /^Mode: / })
  await expect(model).toBeVisible()
  const cut = await model.locator('span.truncate').evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(cut).toBe(0)
  await expect(mode.locator('span.truncate')).toHaveCSS('position', 'absolute')
})

test('a menu lines up the names of its picks with the names of its actions', async ({ page, request }) => {
  await createWorkspace(request, 'Phone menu line')
  await page.goto('/#agents')
  await bar(page)
    .getByRole('button', { name: /^Workspace: / })
    .tap()
  const pick = page.getByRole('menuitemradio').first()
  const action = page.getByRole('menuitem', { name: 'New workspace' })
  const start = async (item: Locator) =>
    item.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let text = walker.nextNode()
      while (text !== null && text.textContent?.trim() === '') {
        text = walker.nextNode()
      }
      const range = document.createRange()
      range.selectNodeContents(text ?? el)
      return range.getBoundingClientRect().left
    })
  await expect.poll(async () => Math.abs((await start(pick)) - (await start(action)))).toBeLessThan(1)
})

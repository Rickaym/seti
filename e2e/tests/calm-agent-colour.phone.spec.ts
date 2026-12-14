import type { Page } from '@playwright/test'
import {
  agentVar,
  colouredAsker,
  colouredChat,
  colourIn,
  COLOURS,
  reply,
  roundBox,
  sendButton,
} from './support/agent-colour.js'
import { CALM_CHAT, messageBox } from './support/calm-chat.js'
import { agentHeader } from './support/calm-header.js'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const bubble = (page: Page) => page.getByRole('main').locator('[data-own-message] [data-find-text]').first()

test('on a phone an agent colour marks its name, bubble, ring and Send, and differs per agent', async ({ page }) => {
  const teal = await colouredChat('Phone teal', COLOURS.teal)
  const pink = await colouredChat('Phone pink', COLOURS.pink)
  await page.goto(`/#agents/${teal}`)
  await expect(bubble(page)).toContainText(CALM_CHAT.prompt)
  const agent = await colourIn(messageBox(page), '--agent')
  const planet = agentHeader(page).locator('[data-planet]')
  await expect(planet).toBeVisible()
  await expect(planet).toHaveCSS('color', agent)
  const name = await agentHeader(page).locator('h2').boundingBox()
  const planetBox = await planet.boundingBox()
  expect((planetBox?.x ?? 0) + (planetBox?.width ?? 0)).toBeLessThanOrEqual(name?.x ?? 0)
  await expect(bubble(page)).toHaveCSS('background-color', await colourIn(messageBox(page), '--agent-faint'))
  await expectFitsPhone(page, 'the coloured agent view')

  await reply(page).tap()
  await expect(reply(page)).toHaveCSS('caret-color', agent)
  const ring = await colourIn(roundBox(page), '--agent-ring')
  expect(await roundBox(page).evaluate((box) => getComputedStyle(box).boxShadow)).toContain(ring)
  await reply(page).fill('A phone draft')
  await expect(sendButton(page)).toHaveCSS('background-color', agent)
  const tealVar = await agentVar(page)

  await page.goto(`/#agents/${pink}`)
  await expect(bubble(page)).toBeVisible()
  expect(await agentVar(page)).not.toBe(tealVar)
})

test('on a phone an orange agent that needs you keeps the attention mark and a neutral Send', async ({ page }) => {
  const id = await colouredAsker(COLOURS.orange)
  await page.goto(`/#agents/${id}`)
  const attention = await tokenColour(page, '--attention')
  const back = agentHeader(page).getByRole('button', { name: 'Back to agents' })
  await expect(back.locator('[data-glyph="blocked"]')).toHaveCSS('color', attention)
  const planet = agentHeader(page).locator('[data-planet="blocked"]')
  await expect(planet).toBeVisible()
  await expect(planet).not.toHaveCSS('color', attention)
  await expect(planet.locator('.stroke-attention')).toHaveCSS('stroke', attention)
  await reply(page).fill('A phone draft while it waits')
  await expect(sendButton(page)).toHaveCSS('background-color', await tokenColour(page, '--primary'))
})

test("on a phone selected text on an agent's page takes the agent's colour, each agent its own", async ({ page }) => {
  const teal = await colouredChat('Teal selection', COLOURS.teal)
  const pink = await colouredChat('Pink selection', COLOURS.pink)
  await page.goto(`/#agents/${teal}`)
  await expect(bubble(page)).toContainText(CALM_CHAT.prompt)
  const first = await colourIn(bubble(page), '--agent-select')
  expect(first).not.toBe(await tokenColour(page, '--agent-select'))

  await page.goto(`/#agents/${pink}`)
  await expect(bubble(page)).toContainText(CALM_CHAT.prompt)
  expect(await colourIn(bubble(page), '--agent-select')).not.toBe(first)
})

import type { Page } from '@playwright/test'
import {
  agentVar,
  colourAgent,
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
import { startCalm, tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { editsLine, seedTurnEdits } from './support/turn-edits.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const bubble = (page: Page) => page.getByRole('main').locator('[data-own-message] [data-find-text]').first()
const sidebarRow = (page: Page, id: string) =>
  page.getByRole('complementary', { name: 'Sidebar' }).locator(`[data-task-id="${id}"] [data-row-nav]`)

test('with the Calm layout off an agent view sets no colour variable and keeps its classic box', async ({ page }) => {
  const id = await colouredChat('Classic colour', COLOURS.teal)
  await page.goto(`/#agents/${id}`)
  await expect(page.getByText(CALM_CHAT.outro)).toBeVisible()
  expect(await agentVar(page)).toBe('')
  await expect(page.getByRole('main').locator('[data-agent-tick]')).toHaveCount(0)
})

test('an agent colour runs through its view: header tick, caret, ring, Send, bubble and its row', async ({ page }) => {
  await startCalm(page)
  const id = await colouredChat('Teal thread', COLOURS.teal)
  await page.goto(`/#agents/${id}`)
  await expect(bubble(page)).toContainText(CALM_CHAT.prompt)
  const agent = await colourIn(messageBox(page), '--agent')
  expect(agent).not.toBe(await tokenColour(page, '--running'))

  const tick = agentHeader(page).locator('[data-agent-tick]')
  await expect(tick).toBeVisible()
  await expect(tick).toHaveCSS('background-color', agent)

  const faint = await colourIn(messageBox(page), '--agent-faint')
  expect(faint).not.toBe(await tokenColour(page, '--accent'))
  await expect(bubble(page)).toHaveCSS('background-color', faint)

  const row = sidebarRow(page, id)
  await expect(row).toHaveAttribute('aria-current', 'true')
  await expect(row).toHaveCSS('background-color', faint)
  expect((await row.locator('[data-agent-tick]').boundingBox())?.height).toBe(16)

  await reply(page).click()
  await expect(reply(page)).toHaveCSS('caret-color', agent)
  const ring = await colourIn(roundBox(page), '--agent-ring')
  expect(await roundBox(page).evaluate((box) => getComputedStyle(box).boxShadow)).toContain(ring)
  await reply(page).fill('A draft in the agent colour')
  await expect(sendButton(page)).toHaveCSS('background-color', agent)
})

test('two agents carry different colours, and one without a colour stays neutral', async ({ page }) => {
  await startCalm(page)
  const teal = await colouredChat('Teal agent', COLOURS.teal)
  const pink = await colouredChat('Pink agent', COLOURS.pink)
  const plain = await colouredChat('Plain agent', null)
  const seen: string[] = []
  for (const id of [teal, pink]) {
    await page.goto(`/#agents/${id}`)
    await expect(bubble(page)).toBeVisible()
    seen.push(await agentVar(page))
  }
  expect(seen[0]).toMatch(/^#[0-9a-f]{6}$/)
  expect(seen[1]).toMatch(/^#[0-9a-f]{6}$/)
  expect(seen[0]).not.toBe(seen[1])

  await page.goto(`/#agents/${plain}`)
  await expect(bubble(page)).toBeVisible()
  await expect(agentHeader(page).locator('[data-agent-tick]')).toHaveCount(0)
  await expect(bubble(page)).toHaveCSS('background-color', await tokenColour(page, '--accent'))
  await reply(page).fill('A neutral draft')
  await expect(sendButton(page)).toHaveCSS('background-color', await tokenColour(page, '--primary'))
})

test('while an orange agent needs you the card keeps attention and the agent colour steps back', async ({ page }) => {
  await startCalm(page)
  const id = await colouredAsker(COLOURS.orange)
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('main').locator('[data-request-card]')
  await expect(card).toContainText('*.colour.example.com')
  const attention = await tokenColour(page, '--attention')
  await expect(card.locator('[data-glyph="blocked"]').first()).toHaveCSS('color', attention)

  const agent = await colourIn(messageBox(page), '--agent')
  expect(agent).not.toBe(attention)
  await expect(agentHeader(page).locator('[data-agent-tick]')).toHaveCSS('background-color', agent)
  await reply(page).fill('A draft while it waits')
  await expect(sendButton(page)).toHaveCSS('background-color', await tokenColour(page, '--primary'))
  expect(await colourIn(roundBox(page), '--agent-ring')).toBe(await tokenColour(page, '--accent'))
})

test("the mark of a turn's Edited line takes the agent colour", async ({ page }) => {
  await startCalm(page)
  const { id } = await seedTurnEdits()
  await colourAgent(id, COLOURS.pink)
  await page.goto(`/#agents/${id}`)
  const mark = editsLine(page).locator('[data-edits-mark]')
  await expect(mark).toBeVisible()
  await expect(mark).toHaveCSS('color', await colourIn(messageBox(page), '--agent'))
})

import type { Page } from '@playwright/test'
import {
  expectFoundFarBack,
  expectSnippetDrawn,
  palette,
  paletteInput,
  seedMarkdownChat,
  seedTwoAgents,
  type TwoAgents,
} from './support/conversation-search.js'
import { expect, test } from './support/fixtures.js'

async function openPalette(page: Page) {
  await page.keyboard.press('Control+k')
  await expect(paletteInput(page)).toBeFocused()
}

const agentGroup = (page: Page, seeded: TwoAgents['far']) => palette(page).getByRole('group', { name: seeded.title })

test('? searches every agent and opens a hit far back at its message, by keyboard', async ({ page }) => {
  test.setTimeout(60_000)
  const seeded = await seedTwoAgents()
  await page.goto('/#agents')
  await openPalette(page)
  await expect(palette(page).getByRole('option', { name: /Search conversations/ })).toBeVisible()

  await page.keyboard.type(`?${seeded.needle}`)
  const far = agentGroup(page, seeded.far)
  await expect(far.getByRole('option')).toHaveCount(3)
  await expect(agentGroup(page, seeded.near)).toHaveCount(0)
  await expect(far.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await expect(far.getByRole('option').first().locator('mark').first()).toContainText(seeded.needle.split('-')[0] ?? '')

  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(far.getByRole('option').nth(2)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(palette(page)).toBeHidden()
  await expectFoundFarBack(page, seeded)
})

test('choosing Search conversations switches the palette, and a hit opens the other agent', async ({ page }) => {
  const seeded = await seedTwoAgents()
  await page.goto(`/#agents/${seeded.far.id}`)
  await openPalette(page)
  await palette(page)
    .getByRole('option', { name: /Search conversations/ })
    .click()
  await expect(paletteInput(page)).toHaveValue('?')
  await expect(palette(page).getByRole('status')).toHaveText(/Type a few words/)

  await page.keyboard.type('zzqq xxvv')
  await expect(palette(page).getByRole('status')).toHaveText(/No message matches/)

  await paletteInput(page).fill(`?${seeded.other} roll`)
  const near = agentGroup(page, seeded.near)
  await expect(near.getByRole('option')).toHaveCount(1)
  await near.getByRole('option').click()
  await expect(page).toHaveURL(new RegExp(`#agents/${seeded.near.id}$`))
  await expect(page.getByTestId('chat-find-input')).toHaveValue(`${seeded.other} rollout`)
  await expect(page.locator('[data-find-current]')).toContainText(`The ${seeded.other} rollout is planned`)
})

test('Escape closes the conversation search and Backspace returns to places', async ({ page }) => {
  await page.goto('/#agents')
  await openPalette(page)
  await page.keyboard.type('?')
  await expect(palette(page).getByText('Backspace')).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect(palette(page).getByRole('option', { name: /Search conversations/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(palette(page)).toBeHidden()
})

test('a hit draws its Markdown with the match marked inside bold text and code', async ({ page }) => {
  const seeded = await seedMarkdownChat()
  await page.goto('/#agents')
  await openPalette(page)
  await page.keyboard.type(`?${seeded.word}`)
  const hit = palette(page).getByRole('group', { name: seeded.title }).getByRole('option')
  await expect(hit).toHaveCount(1)
  await expectSnippetDrawn(hit, seeded.word)
})

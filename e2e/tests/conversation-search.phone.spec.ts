import {
  expectFoundFarBack,
  expectSnippetDrawn,
  palette,
  paletteInput,
  seedMarkdownChat,
  seedTwoAgents,
} from './support/conversation-search.js'
import { expect, test } from './support/fixtures.js'
import { fromMore } from './support/frame.js'
import { expectTouchTarget } from './support/phone-layout.js'

test('searches every agent from the palette on a phone and opens a hit at its message', async ({ page }) => {
  test.setTimeout(60_000)
  const seeded = await seedTwoAgents()
  await page.goto('/#agents')
  await (await fromMore(page, 'Search')).tap()
  await expect(palette(page)).toBeVisible()

  const hint = palette(page).getByRole('option', { name: /Search conversations/ })
  await expectTouchTarget(hint, 'Search conversations')
  await hint.tap()
  await expect(paletteInput(page)).toHaveValue('?')
  await paletteInput(page).fill(`?${seeded.needle}`)

  const far = palette(page).getByRole('group', { name: seeded.far.title })
  await expect(far.getByRole('option')).toHaveCount(3)
  await expect(palette(page).getByRole('group', { name: seeded.near.title })).toHaveCount(0)
  const oldest = far.getByRole('option').nth(2)
  await expectTouchTarget(oldest, 'a hit')
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll).toBe(0)

  await oldest.tap()
  await expect(palette(page)).toBeHidden()
  await expectFoundFarBack(page, seeded)
})

test('on a phone, a hit draws its Markdown with the match marked', async ({ page }) => {
  const seeded = await seedMarkdownChat()
  await page.goto('/#agents')
  await (await fromMore(page, 'Search')).tap()
  await palette(page)
    .getByRole('option', { name: /Search conversations/ })
    .tap()
  await paletteInput(page).fill(`?${seeded.word}`)
  const hit = palette(page).getByRole('group', { name: seeded.title }).getByRole('option')
  await expect(hit).toHaveCount(1)
  await expectSnippetDrawn(hit, seeded.word)
})
